"""
Pozisyon kodlaması (positional encoding) türleri. Dikkat mekanizması sıra bilmez; token'ın dizideki yeri
modele bu yollardan biriyle bildirilir:

  learned     öğrenilen tablo wpe[pozisyon]; token vektörüne eklenir (GPT-2, dimag/model.py'deki GPT)
  sinusoidal  sabit sin/cos tablosu; token vektörüne eklenir (Vaswani 2017)
  alibi      dikkat puanlarına uzaklıkla orantılı ceza eklenir, embedding'e bir şey eklenmez
  none        pozisyon bilgisi yok

RoPE (q ve k'yı pozisyona göre döndürme) embedding'in işi değildir: embedding'e bir şey eklemez, dikkat adımlarında
uygulanır. Bu yüzden TYPES'ta yok; rope_angles/apply_rope forward kartının `rope` işlemi (dimag/program.py) için burada durur.

Bu dosya yalnız hesap fonksiyonlarını içerir (torch); arayüz bunları gösterir, GPT sınıfına henüz bağlı değildir.
"""

import torch

TYPES = ("learned", "sinusoidal", "alibi", "none")


def sinusoidal(T: int, d: int, base: float = 10000.0, device: str = "cpu") -> torch.Tensor:
    """PE[pos, 2i] = sin(pos / base^(2i/d)), PE[pos, 2i+1] = cos(...). Şekil [T, d]; öğrenilen parametre yok."""
    pos = torch.arange(T, dtype=torch.float32, device=device)[:, None]
    two_i = torch.arange(0, d, 2, dtype=torch.float32, device=device)
    angle = pos / base ** (two_i / d)                    # [T, ceil(d/2)]
    pe = torch.zeros(T, d, device=device)
    pe[:, 0::2] = torch.sin(angle)
    pe[:, 1::2] = torch.cos(angle[:, : d // 2])
    return pe


def rope_angles(T: int, d: int, base: float = 10000.0, device: str = "cpu") -> torch.Tensor:
    """Her pozisyon ve boyut çifti için dönüş açısı θ[pos, i] = pos * base^(-2i/d). Şekil [T, d/2]; d çift olmalı."""
    if d % 2:
        raise ValueError("RoPE için boyut çift olmalı")
    pos = torch.arange(T, dtype=torch.float32, device=device)[:, None]
    inv_freq = base ** (-torch.arange(0, d, 2, dtype=torch.float32, device=device) / d)
    return pos * inv_freq[None, :]


def apply_rope(x: torch.Tensor, angles: torch.Tensor) -> torch.Tensor:
    """x [T, d]: yarı-yarıya bölünen çiftleri açıyla döndürür (Qwen/Llama'daki rotate_half düzeni)."""
    half = x.shape[-1] // 2
    x1, x2 = x[..., :half], x[..., half:]
    cos, sin = torch.cos(angles), torch.sin(angles)
    return torch.cat((x1 * cos - x2 * sin, x2 * cos + x1 * sin), dim=-1)


def rope(x: torch.Tensor, base: float = 10000.0) -> torch.Tensor:
    """RoPE: x [..., T, d] matrisinin her satırı (token vektörü) kendi konumuna göre döndürülür; aynı şekilde bir matris döner.
    Dikkatte q ve k ayrı ayrı döndürülür, böylece q·kᵀ puanı yalnız göreli uzaklığa (i − j) bağlı kalır."""
    return apply_rope(x, rope_angles(x.shape[-2], x.shape[-1], base, device=x.device))


def alibi_bias(T: int, slope: float = 0.5, device: str = "cpu") -> torch.Tensor:
    """Dikkat puanlarına eklenen ceza [T, T]: -slope * (i - j), j <= i. Gelecek (j > i) zaten maskeli: NaN ile işaretlenir."""
    i = torch.arange(T, device=device)[:, None]
    j = torch.arange(T, device=device)[None, :]
    bias = -slope * (i - j).float()
    return torch.where(j <= i, bias, torch.full_like(bias, float("nan")))
