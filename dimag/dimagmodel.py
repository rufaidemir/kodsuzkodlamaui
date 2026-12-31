"""
DimagModel: parçaları art arda bağlayan model. Şimdilik: embedding, nedensel dikkat (pozisyon kodlaması RoPE: dikkatin içinde q ve k'ya uygulanır), çıkış başı.
Yeni katman eklendikçe forward'a bir satır eklenir (sıradakiler: MLP, LayerNorm ...).

forward'ın her satırı arayüzdeki DimagModel kartının bir satırıdır (aynı sırada, aynı değişken adlarıyla;
dimag/program.py model_program):
  x = embedding(ids)  →  y = attention(x)  →  logits = head(y)   (pozisyon: RoPE dikkatin içinde q,k'ya uygulanır)

generate: forward'ın logits'iyle bir token seçip diziye ekler, bunu tekrarlar (dimag/dimagmodel.py ile kartın ürettiği kodda aynı metin; server/codegen.py GENERATE).
"""

import torch
import torch.nn as nn

from .dembedding import DEmbedding
from .dhead import DHead
from .dmultiheadcausalattention import DMultiHeadCausalAttention


class DimagModel(nn.Module):
    def __init__(self, vocab_size: int, n_embd: int, n_head: int = 1, causal: bool = True, dropout: float = 0.0, context_length: int = 1024, rope: bool = True, device: str = "cpu"):
        super().__init__()
        self.vocab_size = vocab_size
        self.context_length = context_length
        self.embedding = DEmbedding(vocab_size, n_embd, device=device)
        self.attention = DMultiHeadCausalAttention(n_embd, n_head=n_head, causal=causal, dropout=dropout, context_length=context_length, rope=rope, device=device)
        self.head = DHead(n_embd, vocab_size, device=device)

    def forward(self, ids: torch.Tensor) -> torch.Tensor:
        """ids [T] ya da [B,T] (tamsayı) → logits [..., T, vocab]."""
        x = self.embedding(ids)
        y = self.attention(x)
        logits = self.head(y)
        return logits

    @torch.no_grad()
    def generate(self, ids: torch.Tensor, max_new_tokens: int, temperature: float = 1.0, top_k: int = None) -> torch.Tensor:
        """ids [T] ya da [B,T] → aynı sayıda satır, sonuna max_new_tokens token eklenmiş. temperature < 1 seçimi keskinleştirir, > 1 dağıtır;
        top_k verilirse yalnız en yüksek puanlı k token arasından seçilir (top_k=1: hep en olası token)."""
        if temperature <= 0:
            raise ValueError(f"temperature 0'dan büyük olmalı (verilen {temperature}); hep en olası token için top_k=1 kullan")
        was_training = self.training
        self.eval()                                                  # üretimde dropout kapalı
        single = ids.dim() == 1
        ids = ids.unsqueeze(0) if single else ids
        for _ in range(max_new_tokens):
            window = ids[:, -self.context_length:]                   # dikkat en çok context_length token görür
            logits = self(window)[:, -1, :]                          # yalnız son konum: bir sonraki token'ın puanları
            if logits.shape[-1] != self.vocab_size:
                raise ValueError(f"forward'ın çıktısı vocab boyutunda değil ({logits.shape[-1]} ≠ {self.vocab_size}): son satır DHead olmalı")
            logits = logits / temperature
            if top_k is not None:
                kth = torch.topk(logits, min(top_k, logits.shape[-1])).values[:, -1:]
                logits = logits.masked_fill(logits < kth, float("-inf"))
            nxt = torch.multinomial(torch.softmax(logits, dim=-1), num_samples=1)
            ids = torch.cat([ids, nxt], dim=1)
        self.train(was_training)
        return ids[0] if single else ids
