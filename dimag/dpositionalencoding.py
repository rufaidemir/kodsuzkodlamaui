"""
Sinüzoidal pozisyon kodlaması katmanı: her konum için sabit bir sin/cos vektörü (dimag/posenc.py sinusoidal). Öğrenilen parametresi yok.

Tablo [context_length × n_embd] bir kez kurulur (her forward'da yeniden değil), buffer olarak tutulur: state_dict'e girmez,
.to(device) ile taşınır. forward x'in konum sayısı kadar satırını döner; token vektörüne eklemek çağıranın işidir (x = x + p).
"""

import torch
import torch.nn as nn

from .posenc import sinusoidal


class DPositionalEncoding(nn.Module):
    def __init__(self, n_embd: int, context_length: int = 1024, device: str = "cpu"):
        super().__init__()
        self.register_buffer("table", sinusoidal(context_length, n_embd, device=device), persistent=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [..., T, C] → [T, C]: ilk T konumun pozisyon vektörleri (x ile aynı tür ve aygıtta)."""
        T = x.shape[-2]
        if T > self.table.shape[0]:
            raise ValueError(f"dizi uzunluğu ({T}) context_length'i ({self.table.shape[0]}) aşıyor")
        return self.table[:T].to(device=x.device, dtype=x.dtype)
