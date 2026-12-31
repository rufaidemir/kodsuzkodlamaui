"""Metrik: JSONL logu oku -> loss/perplexity grafigi (PNG) + ozet."""

import json
import os
from typing import List, Dict

import matplotlib
matplotlib.use("Agg")  # başsız (GUI yok)
import matplotlib.pyplot as plt


def read_log(log_path: str) -> List[Dict]:
    rows = []
    with open(log_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def plot_metrics(log_path: str, out_png: str = "checkpoints/metrics.png") -> str:
    rows = read_log(log_path)
    if not rows:
        print("Log bos.")
        return ""

    steps = [r["step"] for r in rows]
    train = [r.get("train_loss") for r in rows]
    val_steps = [r["step"] for r in rows if r.get("val_loss") is not None]
    val = [r["val_loss"] for r in rows if r.get("val_loss") is not None]
    val_ppl = [r["val_ppl"] for r in rows if r.get("val_ppl") is not None]

    fig, ax = plt.subplots(1, 2, figsize=(13, 4.5))
    ax[0].plot(steps, train, label="train loss", alpha=0.7, lw=1)
    if val:
        ax[0].plot(val_steps, val, label="val loss", marker="o", lw=1.5)
    ax[0].set_xlabel("adim"); ax[0].set_ylabel("loss"); ax[0].set_title("Loss"); ax[0].legend(); ax[0].grid(alpha=0.3)

    if val_ppl:
        ax[1].plot(val_steps, val_ppl, color="tab:red", marker="o", lw=1.5)
    ax[1].set_xlabel("adim"); ax[1].set_ylabel("perplexity"); ax[1].set_title("Val Perplexity"); ax[1].grid(alpha=0.3)

    fig.tight_layout()
    os.makedirs(os.path.dirname(out_png) or ".", exist_ok=True)
    fig.savefig(out_png, dpi=120)
    plt.close(fig)
    print(f"Grafik kaydedildi -> {out_png}")
    return out_png


def summary(log_path: str) -> None:
    rows = read_log(log_path)
    if not rows:
        print("Log bos."); return
    last = rows[-1]
    vals = [r for r in rows if r.get("val_loss") is not None]
    best = min(vals, key=lambda r: r["val_loss"]) if vals else None
    tps = [r.get("tokens_per_sec") for r in rows if r.get("tokens_per_sec")]
    mem = [r.get("gpu_mem_mb") for r in rows if r.get("gpu_mem_mb")]
    print("=" * 48)
    print(f"Toplam adim        : {last['step']}")
    print(f"Son train loss     : {last.get('train_loss'):.4f}")
    if best:
        print(f"En iyi val loss    : {best['val_loss']:.4f} (adim {best['step']}, ppl {best['val_ppl']:.1f})")
    if tps:
        print(f"Ort. token/sn      : {sum(tps)/len(tps):,.0f}")
    if mem:
        print(f"Maks VRAM          : {max(mem):.0f} MB")
    print("=" * 48)


if __name__ == "__main__":
    import sys
    log = sys.argv[1] if len(sys.argv) > 1 else "checkpoints/metrics.jsonl"
    summary(log)
    plot_metrics(log)
