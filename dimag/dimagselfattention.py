"""
Attention katmanı: embedding'den çıkan vektörler birbirine bakar (dimag/dembedding.py'nin çıktısı buraya girer).

DimagSelfAttention tek kafalı nedensel öz-dikkat (causal self-attention) bloğudur; anlaşılsın diye en yalın haliyle,
F.scaled_dot_product_attention kullanmadan elle yazılmıştır. forward'ın her satırı arayüzdeki forward kartının bir satırıdır
(aynı sırada, aynı değişken adlarıyla; dimag/program.py attention_program):
  q, k, v = x·Wq, x·Wk, x·Wv  →  s = q·kᵀ / √boyut  →  gelecek -∞ (maske)  →  w = softmax(s)  →  w = dropout(w)  →  o = w·v  →  y = o·Wo
Çok kafa ve tek matris (c_attn) şimdilik yok (maske context_length × context_length bir buffer olarak bir kez kurulur): önce okunur olsun, sonra sıkıştırılır.
Not: dimag/model.py'deki eski CausalSelfAttention'dan farklı parametre adları kullanır; eski checkpoint'ler buraya yüklenmez.
"""

import math

import torch
import torch.nn as nn


class DimagSelfAttention(nn.Module):
    def __init__(self, n_embd: int, bias: bool = False, causal: bool = True, dropout: float = 0.0, context_length: int = 1024, device: str = "cpu"):
        super().__init__()
        self.n_embd = n_embd
        self.causal = causal
        self.Wq = nn.Linear(n_embd, n_embd, bias=bias, device=device)   # "ne arıyorum"
        self.Wk = nn.Linear(n_embd, n_embd, bias=bias, device=device)   # "ben neyim"
        self.Wv = nn.Linear(n_embd, n_embd, bias=bias, device=device)   # "ne vereceğim"
        self.Wo = nn.Linear(n_embd, n_embd, bias=bias, device=device)   # çıkış matrisi
        self.attn_dropout = nn.Dropout(dropout)    # dikkat ağırlıklarına uygulanır (yalnız model.train() iken)
        # maske bir kez kurulur (her forward'da yeniden değil); öğrenilmez, state_dict'e girmez, .to(device) ile ağırlıklarla birlikte taşınır
        self.register_buffer("future", torch.triu(torch.ones(context_length, context_length, dtype=torch.bool, device=device), diagonal=1), persistent=False)

    def causal_mask(self, s: torch.Tensor) -> torch.Tensor:
        """Gelecekteki konumları (j > i) -∞ yapar; softmax'ta 0 olurlar. causal=False ise skor aynen döner."""
        if not self.causal:
            return s
        T = s.shape[-1]
        if T > self.future.shape[0]:
            raise ValueError(f"dizi uzunluğu ({T}) context_length'i ({self.future.shape[0]}) aşıyor")
        return s.masked_fill(self.future[:T, :T], float("-inf"))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [B,T,C] → [B,T,C]."""
        x = x.to(self.Wq.weight.device)   # girdi ağırlıklarla aynı aygıtta olmalı
        q = self.Wq(x)
        k = self.Wk(x)
        v = self.Wv(x)
        kT = k.transpose(-2, -1)
        s = q @ kT
        s = s / math.sqrt(self.n_embd)
        s = self.causal_mask(s)
        w = torch.softmax(s, dim=-1)
        w = self.attn_dropout(w)
        o = w @ v
        y = self.Wo(o)
        return y
