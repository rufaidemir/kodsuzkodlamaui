"""Faz 1 uretim: checkpoint + tokenizer yukle, prompt'u devam ettir."""

import torch

from .config import GPTConfig
from .model import GPT
from .tokenizer import load_bpe


def load_model(ckpt_path: str = "checkpoints/best.pt", device: str = "cuda"):
    ckpt = torch.load(ckpt_path, map_location=device)
    gcfg = GPTConfig(**ckpt["config"])
    model = GPT(gcfg).to(device)
    model.load_state_dict(ckpt["model"])
    model.eval()
    tok = load_bpe(ckpt.get("tokenizer_path", "tokenizer.json"))
    return model, tok, gcfg


def generate(prompt: str, ckpt_path: str = "checkpoints/best.pt", device: str = "cuda",
             max_new_tokens: int = 120, temperature: float = 0.8, top_k: int = 200) -> str:
    model, tok, _ = load_model(ckpt_path, device)
    ids = tok.encode(prompt).ids
    x = torch.tensor([ids], dtype=torch.long, device=device)
    out = model.generate(x, max_new_tokens=max_new_tokens, temperature=temperature, top_k=top_k)
    return tok.decode(out[0].tolist())


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("prompt", nargs="?", default="Türkiye")
    p.add_argument("--ckpt", default="checkpoints/best.pt")
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--max_new_tokens", type=int, default=120)
    p.add_argument("--temperature", type=float, default=0.8)
    p.add_argument("--top_k", type=int, default=200)
    a = p.parse_args()
    print(generate(a.prompt, a.ckpt, a.device, a.max_new_tokens, a.temperature, a.top_k))
