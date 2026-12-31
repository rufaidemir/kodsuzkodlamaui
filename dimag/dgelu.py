"""
GELU aktivasyonu: her değeri, standart normal dağılımın o değere kadarki olasılığıyla (Φ) çarpar. ReLU gibi negatifleri keser ama
sert bir köşe yerine yumuşak geçiş yapar; küçük negatifler tamamen sıfırlanmaz.

  gelu(x) = x · Φ(x) = 0.5 · x · (1 + erf(x / √2))

DGelu F.gelu kullanmadan, erf ile elle yazılmıştır. Parametresi yoktur (yalnız bir fonksiyon), şekli değiştirmez.
"""

import math

import torch
import torch.nn as nn


class DGelu(nn.Module):
    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [...] → aynı şekilde [...]."""
        return 0.5 * x * (1.0 + torch.erf(x / math.sqrt(2.0)))
