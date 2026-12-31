"""
Çok kafalı nedensel öz-dikkat (multi-head causal self-attention), en yalın haliyle: her kafa için ayrı Wq, Wk, Wv ve bir `for` döngüsü.

Her kafa D = n_embd / n_head boyutlu kendi q, k, v'sini hesaplar (dimag/dimagselfattention.py'nin tek kafası ile aynı adımlar, yalnız
Wq/Wk/Wv [C×D]); kafaların çıktıları yan yana eklenir (torch.cat) ve Wo ile karıştırılır. Hız için reshape/transpose ile tek matris
(c_attn) yazılabilir ama önce okunur olsun. n_head=1 iken DimagSelfAttention ile aynı sonucu verir.

forward'ın döngü gövdesindeki her satır arayüzdeki forward kartında kafa başına bir satırdır (aynı sıra; değişken adlarına kafa
numarası eklenir: q0, k0, v0, … q1, k1, v1, …): dimag/program.py multihead_program.
Not: dimag/model.py'deki eski CausalSelfAttention'dan farklı parametre adları kullanır; eski checkpoint'ler buraya yüklenmez.
"""

import math

import torch
import torch.nn as nn

from .posenc import rope


class DMultiHeadCausalAttention(nn.Module):
    def __init__(self, n_embd: int, n_head: int = 1, bias: bool = False, causal: bool = True, dropout: float = 0.0,
                 context_length: int = 1024, rope: bool = False, rope_base: float = 10000.0, device: str = "cpu"):
        super().__init__()
        if n_head < 1 or n_embd % n_head:
            raise ValueError(f"n_embd ({n_embd}) n_head'e ({n_head}) bölünmeli")
        self.n_embd, self.n_head, self.causal = n_embd, n_head, causal
        self.head_dim = n_embd // n_head
        if rope and self.head_dim % 2:
            raise ValueError(f"RoPE için kafa boyutu (n_embd/n_head = {self.head_dim}) çift olmalı")
        self.rope, self.rope_base = rope, rope_base   # RoPE: konum bilgisi q ve k'yı döndürerek girer (x'e pozisyon eklenmez)
        self.Wq = nn.ModuleList([nn.Linear(n_embd, self.head_dim, bias=bias, device=device) for _ in range(n_head)])   # kafa başına "ne arıyorum"
        self.Wk = nn.ModuleList([nn.Linear(n_embd, self.head_dim, bias=bias, device=device) for _ in range(n_head)])   # kafa başına "ben neyim"
        self.Wv = nn.ModuleList([nn.Linear(n_embd, self.head_dim, bias=bias, device=device) for _ in range(n_head)])   # kafa başına "ne vereceğim"
        self.Wo = nn.Linear(n_embd, n_embd, bias=bias, device=device)   # kafaları karıştıran çıkış matrisi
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
        """x [B,T,C] (ya da [T,C]) → aynı şekil."""
        x = x.to(self.Wo.weight.device)   # girdi ağırlıklarla aynı aygıtta olmalı
        outs = []
        for h in range(self.n_head):
            q = self.Wq[h](x)
            k = self.Wk[h](x)
            v = self.Wv[h](x)
            if self.rope:
                q = rope(q, self.rope_base)
                k = rope(k, self.rope_base)
            kT = k.transpose(-2, -1)
            s = q @ kT
            s = s / math.sqrt(self.head_dim)
            s = self.causal_mask(s)
            w = torch.softmax(s, dim=-1)
            w = self.attn_dropout(w)
            o = w @ v
            outs.append(o)
        o = torch.cat(outs, dim=-1)
        y = self.Wo(o)
        return y
