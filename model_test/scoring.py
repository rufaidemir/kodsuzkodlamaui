"""
Ölçümün çekirdeği: modelin bir metne verdiği olasılık.

Küçük bir dil modeli soruya yazarak cevap veremez; ama her metne bir olasılık verir. Testlerin hepsi buna dayanır:
  perplexity      : görmediği metni ne kadar iyi tahmin ediyor
  ikili / çoktan seçmeli : seçeneklerden hangisine daha yüksek olasılık veriyor (doğru olana mı?)

Model ve tokenizer dışarıdan verilir (DimagPredictor'daki gibi):
  model(ids [T] ya da [B,T]) → logits [..., T, vocab]   ve   model.context_length
  encode(metin) → id listesi
"""

import math
from typing import Callable, List, Tuple

import torch


class Scorer:
    def __init__(self, model, encode: Callable[[str], List[int]], prefix: str = "\n"):
        self.model = model.eval()
        self.encode = encode
        self.context_length = model.context_length
        self.device = next(model.parameters()).device
        self.prefix = list(encode(prefix))     # ilk token'ın da bir bağlamı olsun diye her metnin önüne konur (modelde BOS yok)
        if not self.prefix:
            raise ValueError("prefix hiç token üretmedi: ilk token'ı puanlamak için en az bir bağlam token'ı gerekir")
        self.truncated = 0                     # bağlama sığmadığı için soldan kırpılan metin sayısı (sonuçla birlikte raporlanır)

    @torch.no_grad()
    def score(self, text: str, context: str = "") -> Tuple[float, int]:
        """log p(text | prefix + context) toplamı (doğal log) ve puanlanan token sayısı. Bağlama sığmazsa soldan kırpılır."""
        ctx = self.prefix + list(self.encode(context)) if context else self.prefix
        cont = list(self.encode(text))
        if not cont:
            raise ValueError("puanlanacak metin hiç token üretmedi")
        ids, start = ctx + cont, len(ctx)
        cut = len(ids) - (self.context_length + 1)      # model en çok context_length token görür, bir sonrakini tahmin eder
        if cut > 0:
            ids, start = ids[cut:], max(start - cut, 1)
            self.truncated += 1
        x = torch.tensor(ids, dtype=torch.long, device=self.device)
        logp = torch.log_softmax(self.model(x[:-1]).float(), dim=-1)          # [T-1, vocab]; satır i: ids[i+1]'in dağılımı
        picked = logp[torch.arange(start - 1, len(ids) - 1, device=self.device), x[start:]]
        return float(picked.sum()), int(picked.numel())

    @torch.no_grad()
    def perplexity(self, text: str, batch_size: int = 32) -> dict:
        """Metni bağlam boyunda art arda pencerelere böler, sonraki-token kaybını ölçer.
        bits_per_byte tokenizer'dan bağımsızdır: farklı sözlük boyutlu modelleri karşılaştırmak için perplexity yerine buna bak."""
        ids = self.prefix + list(self.encode(text))
        T = self.context_length
        nll, n = 0.0, 0
        windows = [ids[i:i + T + 1] for i in range(0, len(ids) - 1, T)]
        groups = {}                                       # aynı boydaki pencereler tek batch'te (yalnız son pencere kısa olabilir)
        for w in windows:
            groups.setdefault(len(w), []).append(w)
        for ws in groups.values():
            for i in range(0, len(ws), batch_size):
                x = torch.tensor(ws[i:i + batch_size], dtype=torch.long, device=self.device)
                logits = self.model(x[:, :-1]).float()
                nll += float(torch.nn.functional.cross_entropy(logits.reshape(-1, logits.shape[-1]), x[:, 1:].reshape(-1), reduction="sum"))
                n += x[:, 1:].numel()
        if n == 0:
            raise ValueError("metin çok kısa: en az bir token puanlanabilmeli")
        loss = nll / n
        return {"tokens": n, "loss": loss, "perplexity": math.exp(min(loss, 50)), "bits_per_byte": nll / math.log(2) / len(text.encode("utf-8"))}
