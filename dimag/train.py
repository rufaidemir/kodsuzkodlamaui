"""
Egitim dongusu (model_egitim_agaci.md 6-8):
  loss -> backward -> AdamW step -> zero_grad, cosine LR, AMP bf16, grad accum.
  Her N adimda JSONL metrik logu + periyodik val + checkpoint + ornek uretim.
"""

import json
import math
import os
import time
from contextlib import nullcontext

import numpy as np
import torch

from .config import GPTConfig, TrainConfig
from .model import GPT
from .data import load_bin, get_batch
from .tokenizer import load_bpe


def _lr(it: int, c: TrainConfig) -> float:
    if it < c.warmup_iters:
        return c.learning_rate * (it + 1) / (c.warmup_iters + 1)
    if it > c.lr_decay_iters:
        return c.min_lr
    ratio = (it - c.warmup_iters) / (c.lr_decay_iters - c.warmup_iters)
    coeff = 0.5 * (1.0 + math.cos(math.pi * ratio))
    return c.min_lr + coeff * (c.learning_rate - c.min_lr)


@torch.no_grad()
def _estimate_loss(model, data_splits, c: TrainConfig, gcfg: GPTConfig):
    model.eval()
    out = {}
    for split, data in data_splits.items():
        losses = torch.zeros(c.eval_iters)
        for k in range(c.eval_iters):
            x, y = get_batch(data, gcfg.block_size, c.batch_size, c.device)
            with _autocast(c):
                _, loss = model(x, y)
            losses[k] = loss.item()
        out[split] = losses.mean().item()
    model.train()
    return out


def _autocast(c: TrainConfig):
    if not c.device.startswith("cuda"):
        return nullcontext()
    dtype = {"bfloat16": torch.bfloat16, "float16": torch.float16}.get(c.dtype, torch.bfloat16)
    return torch.amp.autocast(device_type="cuda", dtype=dtype)


def train(gcfg: GPTConfig, c: TrainConfig):
    torch.manual_seed(c.seed)
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True
    os.makedirs(c.out_dir, exist_ok=True)

    train_data = load_bin(os.path.join(c.data_dir, "train.bin"))
    val_data = load_bin(os.path.join(c.data_dir, "val.bin"))
    splits = {"train": train_data, "val": val_data}
    print(f"Veri: train {len(train_data):,} tok | val {len(val_data):,} tok")

    model = GPT(gcfg).to(c.device)
    print(f"Model: {model.num_params()/1e6:.1f}M parametre (non-embedding)")
    if c.compile:
        model = torch.compile(model)

    optimizer = model.configure_optimizers(c.weight_decay, c.learning_rate, (c.beta1, c.beta2),
                                           "cuda" if c.device.startswith("cuda") else "cpu")
    use_scaler = c.device.startswith("cuda") and c.dtype == "float16"
    scaler = torch.amp.GradScaler(enabled=use_scaler)

    tok = load_bpe(c.tokenizer_path)
    seed_ids = tok.encode("Türkiye").ids

    # temiz log
    if os.path.exists(c.log_path):
        os.remove(c.log_path)
    log_f = open(c.log_path, "a", encoding="utf-8")

    def log(rec):
        log_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        log_f.flush()

    best_val = float("inf")
    t0 = time.time()
    x, y = get_batch(train_data, gcfg.block_size, c.batch_size, c.device)

    for it in range(1, c.max_iters + 1):
        lr = _lr(it, c)
        for g in optimizer.param_groups:
            g["lr"] = lr

        # --- forward + backward, grad accumulation ---
        loss_accum = 0.0
        for micro in range(c.grad_accum):
            with _autocast(c):
                _, loss = model(x, y)
                loss = loss / c.grad_accum
            x, y = get_batch(train_data, gcfg.block_size, c.batch_size, c.device)  # sonraki batch'i önden al
            scaler.scale(loss).backward()
            loss_accum += loss.item()
        if c.grad_clip > 0:
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), c.grad_clip)
        scaler.step(optimizer)
        scaler.update()
        optimizer.zero_grad(set_to_none=True)

        # --- log ---
        if it % c.log_interval == 0:
            dt = time.time() - t0
            toks = c.log_interval * c.batch_size * c.grad_accum * gcfg.block_size
            tps = toks / dt
            mem = torch.cuda.max_memory_allocated() / 1e6 if c.device.startswith("cuda") else 0
            print(f"iter {it:5d} | loss {loss_accum:.4f} | lr {lr:.2e} | {tps:,.0f} tok/s | {mem:.0f}MB")
            log({"step": it, "train_loss": loss_accum, "lr": lr,
                 "tokens_per_sec": tps, "gpu_mem_mb": mem,
                 "val_loss": None, "val_ppl": None})
            t0 = time.time()

        # --- eval + checkpoint ---
        if it % c.eval_interval == 0 or it == c.max_iters:
            losses = _estimate_loss(model, splits, c, gcfg)
            ppl = math.exp(min(losses["val"], 20))
            print(f"  >> eval | train {losses['train']:.4f} | val {losses['val']:.4f} | ppl {ppl:.1f}")
            log({"step": it, "train_loss": losses["train"], "lr": lr,
                 "val_loss": losses["val"], "val_ppl": ppl,
                 "tokens_per_sec": None, "gpu_mem_mb": None})
            if losses["val"] < best_val:
                best_val = losses["val"]
                ckpt = {
                    "model": (model._orig_mod if hasattr(model, "_orig_mod") else model).state_dict(),
                    "config": gcfg.__dict__, "iter": it, "best_val": best_val,
                    "tokenizer_path": c.tokenizer_path,
                }
                torch.save(ckpt, os.path.join(c.out_dir, "best.pt"))
                print(f"  >> checkpoint kaydedildi (val {best_val:.4f})")
            t0 = time.time()

        # --- ornek uretim ---
        if it % c.generate_interval == 0:
            m = model._orig_mod if hasattr(model, "_orig_mod") else model
            ids = torch.tensor([seed_ids], dtype=torch.long, device=c.device)
            out = m.generate(ids, max_new_tokens=60, temperature=0.8, top_k=200)
            print("  ~ ornek:", tok.decode(out[0].tolist()).replace("\n", " ")[:200])
            t0 = time.time()

    log_f.close()
    print(f"Bitti. En iyi val loss: {best_val:.4f}")
    return best_val


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--max_iters", type=int)
    p.add_argument("--batch_size", type=int)
    p.add_argument("--block_size", type=int)
    p.add_argument("--n_layer", type=int)
    p.add_argument("--n_embd", type=int)
    p.add_argument("--vocab_size", type=int)
    p.add_argument("--device", type=str)
    args = p.parse_args()

    gcfg = GPTConfig()
    c = TrainConfig()
    for k in ["block_size", "n_layer", "n_embd", "vocab_size"]:
        if getattr(args, k) is not None:
            setattr(gcfg, k, getattr(args, k))
    for k in ["max_iters", "batch_size", "device"]:
        if getattr(args, k) is not None:
            setattr(c, k, getattr(args, k))
    if args.max_iters is not None:
        c.lr_decay_iters = args.max_iters
    train(gcfg, c)
