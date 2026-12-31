"""
Transformer decoder bloğu (GPT'deki tek katman): dikkat token'ları birbiriyle karıştırır, MLP her token'ı kendi başına işler.
Her iki alt katmanın önünde LayerNorm vardır (pre-norm) ve her alt katmanın sonucu girdiye eklenir (artık / residual bağlantı):

  x1 = x  + attention( ln1(x) )
  y  = x1 + mlp( ln2(x1) )

Alt katmanlar hazır sınıflardır: DLayerNorm, DMultiHeadCausalAttention, DimagMLP. Girdi ile çıktı aynı şekildedir ([T, n_embd]),
bu yüzden bloklar art arda dizilip derinleştirilebilir.

forward'ın her satırı arayüzdeki DimagDecoder kartının bir satırıdır (aynı sırada; dimag/program.py decoder_program).
"""

import torch
import torch.nn as nn

from .dimagmlp import DimagMLP
from .dlayernorm import DLayerNorm
from .dmultiheadcausalattention import DMultiHeadCausalAttention


class DimagDecoder(nn.Module):
    def __init__(self, n_embd: int, n_head: int = 1, hidden_mult: int = 4, causal: bool = True, dropout: float = 0.0,
                 context_length: int = 1024, rope: bool = True, device: str = "cpu"):
        super().__init__()

        self.attention = DMultiHeadCausalAttention(n_embd=n_embd, n_head=n_head, dropout= dropout, context_length=context_length, device=device)
        self.norm1 = DLayerNorm(n_embd, eps=0.000001, device=device)
        self.mlp = DimagMLP(n_embd=n_embd, dropout=dropout, device=device)
        self.norm2 = DLayerNorm(n_embd, 0.00001, device=device)
        
    def forward(self, x):
        res = self.norm1(x)
        
        x = self.attention(x)
        x = self.norm1(x)
        
        x = res+x
        
        res = self.norm2(x)
        x = self.mlp(x)
        x= self.norm2(x)
        
        return res+x
        
