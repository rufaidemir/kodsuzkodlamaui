"""
Katman normalizasyonu: her token vektörünü (satırı) kendi içinde ortalaması 0, varyansı 1 olacak biçimde ölçekler, sonra öğrenilen
gamma ile çarpıp beta ekler. Batch'e değil yalnız o satırın değerlerine bakar (bu yüzden "layer" norm).

  y = (x - ortalama) / √(varyans + eps) · gamma + beta

DLayerNorm nn.LayerNorm kullanmadan, ortalama ve varyans elle hesaplanarak yazılmıştır. gamma=1, beta=0 ile başlar: başlangıçta
yalnız normalize eder, eğitimle ölçek/kayma öğrenilir.
"""

import torch
import torch.nn as nn


class DLayerNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-5, device: str = "cpu"):
        super().__init__()
        self.eps = eps
        self.gamma = nn.Parameter(torch.ones(dim, device=device))    # ölçek
        self.beta = nn.Parameter(torch.zeros(dim, device=device))    # kayma

    def normalize(self, x: torch.Tensor) -> torch.Tensor:
        """Yalnız normalizasyon (gamma/beta'sız): son boyutta ortalama 0, varyans 1."""
        mean = x.mean(dim=-1, keepdim=True)
        var = ((x - mean) ** 2).mean(dim=-1, keepdim=True)   # sapmanın karesinin ortalaması (yanlı varyans, nn.LayerNorm gibi)
        return (x - mean) / torch.sqrt(var + self.eps)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [..., dim] → [..., dim]."""
        return self.normalize(x) * self.gamma + self.beta
