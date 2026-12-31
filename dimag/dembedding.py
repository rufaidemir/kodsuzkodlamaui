"""
Embedding katmanı: token id -> vektör. Vocab (dimag/vocab.py) ve tokenizer (dimag/tokenizer.py) id üretir,
bu dosya o id'yi öğrenilebilir bir vektöre çevirir. Pozisyon bilgisi ayrıdır (dimag/posenc.py).

DEmbedding bir matristir: [vocab × dim]; satır i = token i'nin vektörü. Girişte satır okunur; GPT'de weight tying yüzünden
aynı matris çıkışta logit de hesaplar (h @ weightᵀ). nn.Embedding kullanmadan, indekslemeyle elle yazılmıştır.
"""

import torch
import torch.nn as nn

INIT_STD = 0.02   # GPT-2 başlangıç std'si (dimag/model.py _init_weights ile aynı)


class DEmbedding(nn.Module):
    def __init__(self, vocab_size: int, dim: int, device: str = "cpu"):
        super().__init__()
        # parametre adı `weight`: GPT'de `transformer.wte.weight` olarak kaydedilir (eski checkpoint'lerle aynı anahtar)
        self.weight = nn.Parameter(torch.empty(vocab_size, dim, device=device).normal_(0.0, INIT_STD))

    @classmethod
    def from_array(cls, w, device: str = "cpu") -> "DEmbedding":
        """Hazır bir matristen (numpy/tensor [vocab × dim]) kurar; arayüz eğitilmiş matrisi bu sınıfla okur."""
        w = torch.as_tensor(w, dtype=torch.float32)
        e = cls(w.shape[0], w.shape[1], device)
        with torch.no_grad():
            e.weight.copy_(w)   # copy_ kaynağı hedef aygıta taşır
        return e

    def forward(self, ids: torch.Tensor) -> torch.Tensor:
        """ids [...] (tamsayı) -> vektörler [..., dim]: matrisin satırlarını seçer."""
        return self.weight[ids.to(self.weight.device)]   # id'ler matrisle aynı aygıtta olmalı

    @torch.no_grad()
    def lookup(self, token_id: int) -> torch.Tensor:
        """Tek token'ın satırı [dim]."""
        return self.weight[token_id].clone()

    @torch.no_grad()
    def one_hot_matmul(self, token_id: int) -> torch.Tensor:
        """Aynı satırın one-hot × matris çarpımıyla elde edilişi: satır okumak = [0..1..0] @ W. Sonuç lookup ile aynıdır."""
        one_hot = torch.zeros(self.weight.shape[0], dtype=self.weight.dtype, device=self.weight.device)
        one_hot[token_id] = 1.0
        return one_hot @ self.weight

    @torch.no_grad()
    def neighbors(self, token_id: int, k: int = 12):
        """Kosinüs benzerliğine göre en yakın k token (kendisi hariç): (id'ler, kosinüsler)."""
        unit = self.weight / self.weight.norm(dim=1, keepdim=True).clamp_min(1e-12)
        cos = unit @ unit[token_id]
        cos[token_id] = -2.0   # kendisi komşu sayılmasın
        top = torch.topk(cos, min(k, cos.numel() - 1)).indices
        return top, cos[top]
