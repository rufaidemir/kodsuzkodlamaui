"""
MLP (feed-forward ağ): dikkat token'ları birbiriyle karıştırdıktan sonra her token vektörünü kendi başına, ayrı ayrı işler.
Kapılı (gated) biçimdedir; üç katman adıyla:

  gate_proj : x'i genişletir (n_embd → hidden); GELU'dan geçer, "ne kadar geçsin" kapısı olur
  up_proj   : x'i aynı boyuta genişletir (n_embd → hidden); kapıyla çarpılacak değerler
  down_proj : kapılanmış sonucu geri daraltır (hidden → n_embd)

  y = dropout( down_proj( gelu(gate_proj(x)) * up_proj(x) ) )

Konumlar birbirine bakmaz: her satır (token) aynı üç matrisle bağımsız işlenir. Girdi ile çıktı aynı şekildedir.
"""

import torch
import torch.nn as nn

from .dgelu import DGelu


class DimagMLP(nn.Module):
    def __init__(self, n_embd: int, hidden_mult: int = 4, dropout: float = 0.0, bias: bool = False, device: str = "cpu"):
        super().__init__()
        hidden = hidden_mult * n_embd
        self.gate_proj = nn.Linear(n_embd, hidden, bias=bias, device=device)
        self.up_proj = nn.Linear(n_embd, hidden, bias=bias, device=device)
        self.down_proj = nn.Linear(hidden, n_embd, bias=bias, device=device)
        self.act = DGelu()
        self.dropout = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x [..., n_embd] → [..., n_embd]."""
        gate = self.gate_proj(x)
        gate = self.act(gate)
        up = self.up_proj(x)
        h = gate * up
        return self.dropout(self.down_proj(h))
