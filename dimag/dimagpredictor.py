"""
Eğitilmiş (kaydedilmiş) bir DimagModel'i metinle denemek için sınıf: girdi metni token id'lerine çevrilir, model çalışır, çıktı insan okuyacak biçime döner.

  predict(text)   : girdi token'ları + modelin SONRAKİ token için verdiği puanlar (en olası k token, olasılıklarıyla)
  generate(text)  : girdiyi devam ettirir (DimagModel.generate), metin olarak döner

Tokenizer sınıfın içinde değildir: encode (metin → id listesi) ve decode (id listesi → metin) dışarıdan verilir; böylece model hangi tokenizer'la
eğitildiyse onunla kullanılır.
"""

from typing import Callable, Dict, List, Optional

import torch


class DimagPredictor:
    def __init__(self, model, encode: Callable[[str], List[int]], decode: Callable[[List[int]], str], token_of: Optional[Callable[[int], str]] = None,
                 name: str = "", meta: Optional[dict] = None):
        self.model = model.eval()
        self.encode, self.decode = encode, decode
        self.token_of = token_of or (lambda i: self.decode([i]))     # tek id'nin metni (en olası token listesinde gösterilir)
        self.name, self.meta = name, meta or {}
        self.device = next(model.parameters()).device
        self.n_params = sum(p.numel() for p in model.parameters())

    def _ids(self, text: str) -> torch.Tensor:
        ids = self.encode(text)
        if not ids:
            raise ValueError("girdi metni hiç token üretmedi: metin boş olmasın")
        return torch.tensor(ids[-self.model.context_length:], dtype=torch.long, device=self.device)   # dikkat en çok context_length token görür

    @torch.no_grad()
    def predict(self, text: str, k: int = 5) -> Dict:
        """Girdi → logits [T × vocab]; son konumun puanlarından sonraki token için en olası k seçenek."""
        ids = self._ids(text)
        logits = self.model(ids)                                    # [T, vocab]
        probs = torch.softmax(logits[-1], dim=-1)
        top = torch.topk(probs, min(k, probs.shape[-1]))
        return {"ids": ids.tolist(), "tokens": [self.token_of(i) for i in ids.tolist()], "logits_shape": [int(s) for s in logits.shape],
                "top_next": [{"id": int(i), "token": self.token_of(int(i)), "prob": float(p)} for p, i in zip(top.values, top.indices)]}

    def generate(self, text: str, max_new_tokens: int = 20, temperature: float = 0.8, top_k: Optional[int] = 5) -> str:
        """Girdiyi max_new_tokens token devam ettirir; girdi + üretilen metni döner."""
        out = self.model.generate(self._ids(text), max_new_tokens, temperature=temperature, top_k=top_k)
        return self.decode(out.tolist())
