"""
Çıkış başı (lm_head): her token'ın n_embd boyutlu vektörünü sözlükteki her token için bir puana (logit) çevirir.

  logits = x · W      x [T, n_embd]  →  logits [T, vocab_size]

Bir satırdaki en yüksek puan, modelin o konumdan sonra gelmesini beklediği token'dır; softmax'tan geçirilirse olasılık olur
(kayıp ve üretim bu puanlarla çalışır). Girdi/çıktı şekilleri farklıdır: son boyut n_embd'den vocab_size'a geçer.
"""

import torch
import torch.nn as nn


class DHead(nn.Module):
    def __init__(self, n_embd: int, vocab_size: int, bias: bool = False, device: str = "cpu"):
        super().__init__()
        self.lm_head = nn.Linear(n_embd, vocab_size, bias=bias, device=device)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [..., n_embd] → logits [..., vocab_size]."""
        logits = self.lm_head(x)
        return logits
