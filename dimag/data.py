"""
Veri hattı:
  download_wikipedia → Türkçe Wikipedia'yı (alt küme) indir, temizle, train/val .txt
  build_bin          → BPE ile tokenize, uint16 .bin (memmap) olarak yaz
  load_bin/get_batch → eğitim için rastgele batch (nanoGPT tarzı)
"""

import os
from typing import Tuple

import numpy as np
import torch

from .tokenizer import load_bpe


# ------------------------------------------------------------
# 1) İndirme + temizleme
# ------------------------------------------------------------
def download_wikipedia(out_dir: str = "data", max_mb: int = 150, val_ratio: float = 0.01,
                       config: str = "20231101.tr", min_chars: int = 200) -> Tuple[str, str]:
    """
    wikimedia/wikipedia'dan streaming ile ~max_mb metin indirir.
    Kısa/boş dokümanları eler. train.txt ve val.txt üretir.
    """
    from datasets import load_dataset  # lazy import (Faz 0 kurulumu sonrası)

    os.makedirs(out_dir, exist_ok=True)
    train_path = os.path.join(out_dir, "train.txt")
    val_path = os.path.join(out_dir, "val.txt")

    ds = load_dataset("wikimedia/wikipedia", config, split="train", streaming=True)

    budget = max_mb * 1024 * 1024
    written = 0
    n_docs = 0
    with open(train_path, "w", encoding="utf-8") as ftr, open(val_path, "w", encoding="utf-8") as fva:
        for i, row in enumerate(ds):
            text = (row.get("text") or "").strip()
            if len(text) < min_chars:
                continue
            f = fva if (i % int(1 / val_ratio) == 0) else ftr
            f.write(text + "\n\n")
            written += len(text.encode("utf-8"))
            n_docs += 1
            if written >= budget:
                break

    print(f"Indirildi: {n_docs} dokuman, ~{written/1024/1024:.1f} MB")
    print(f"  train -> {train_path}")
    print(f"  val   -> {val_path}")
    return train_path, val_path


# ------------------------------------------------------------
# 2) Tokenize → .bin
# ------------------------------------------------------------
def build_bin(txt_path: str, bin_path: str, tokenizer_path: str = "tokenizer.json",
              chunk_lines: int = 20000) -> int:
    """txt dosyasını BPE ile tokenize edip uint16 .bin olarak yazar. Toplam token döner."""
    tok = load_bpe(tokenizer_path)
    total = 0
    buf: list[str] = []

    def flush(fh):
        nonlocal total
        if not buf:
            return
        encs = tok.encode_batch(buf)
        ids = [i for e in encs for i in e.ids]
        arr = np.asarray(ids, dtype=np.uint16)
        arr.tofile(fh)
        total += arr.size
        buf.clear()

    with open(txt_path, "r", encoding="utf-8") as ftxt, open(bin_path, "wb") as fbin:
        for line in ftxt:
            line = line.strip()
            if line:
                buf.append(line)
            if len(buf) >= chunk_lines:
                flush(fbin)
        flush(fbin)

    print(f"Tokenize: {txt_path} -> {bin_path}  ({total:,} token)")
    return total


# ------------------------------------------------------------
# 3) Eğitim batch'leri
# ------------------------------------------------------------
def load_bin(path: str) -> np.memmap:
    return np.memmap(path, dtype=np.uint16, mode="r")


def get_batch(data: np.memmap, block_size: int, batch_size: int, device: str) -> Tuple[torch.Tensor, torch.Tensor]:
    ix = torch.randint(len(data) - block_size, (batch_size,))
    x = torch.stack([torch.from_numpy(data[i:i + block_size].astype(np.int64)) for i in ix])
    y = torch.stack([torch.from_numpy(data[i + 1:i + 1 + block_size].astype(np.int64)) for i in ix])
    if device.startswith("cuda"):
        x = x.pin_memory().to(device, non_blocking=True)
        y = y.pin_memory().to(device, non_blocking=True)
    else:
        x, y = x.to(device), y.to(device)
    return x, y
