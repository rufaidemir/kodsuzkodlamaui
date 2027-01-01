"""
Testler. Her biri bir Scorer (ve veri dosyası) alır, sonuç sözlüğü döner. Veri dosyaları model_test/data altındadır
(python -m model_test.download ile iner; kaynaklar ve lisanslar README.md'de).

  perplexity       : görülmemiş Türkçe metinde sonraki-token kaybı, perplexity, bit/bayt
  minimal_pairs    : TurBLiMP — doğru cümleye yanlışından daha yüksek olasılık veriyor mu (dilbilgisi; şans %50)
  preference       : data/pref_pairs.jsonl — doğru cevaba yanlışından daha yüksek olasılık veriyor mu (şans %50)
  belebele         : okuduğunu anlama, 4 seçenek (şans %25)
  tr_mmlu          : Türkçe genel bilgi / sınav soruları, 5 seçenek (şans %20)
  generation       : ürettiği metnin tekrar ve çeşitlilik ölçüleri + örnekler
"""

import csv
import glob
import json
import os
import random
from collections import defaultdict
from typing import Callable, Dict, Iterable, List, Optional

import torch

from .scoring import Scorer


def _sample(rows: list, limit: Optional[int], seed: int = 0) -> list:
    """limit verilirse sabit tohumla rastgele alt küme (her çalıştırmada aynı sorular)."""
    return rows if not limit or len(rows) <= limit else random.Random(seed).sample(rows, limit)


def _jsonl(path: str) -> List[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def perplexity(scorer: Scorer, path: str) -> dict:
    """path: düz metin (.txt) ya da Belebele .jsonl (parçaların her biri bir kez alınır)."""
    if path.endswith(".jsonl"):
        text = "\n\n".join(dict.fromkeys(r["flores_passage"] for r in _jsonl(path)))
    else:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    return {"file": path, "bytes": len(text.encode("utf-8")), **scorer.perplexity(text)}


def _pairs(scorer: Scorer, rows: Iterable[dict]) -> dict:
    """rows: {good, bad, context?, group?}. Doğruluk: log p(good) > log p(bad) olanların oranı; eşitlik yarım puan.
    length_baseline: "kısa olan (az token'lı) kazanır" kuralının doğruluğu. Toplam log-olasılık kısa metni kayırır; hiçbir şey bilmeyen
    (eğitilmemiş) model yaklaşık bu puanı alır, %50'yi değil. Modelin doğruluğu bununla karşılaştırılmalı."""
    hit, base, n = defaultdict(float), defaultdict(float), defaultdict(int)
    win = lambda a, b: 1.0 if a > b else 0.5 if a == b else 0.0
    for r in rows:
        (g, ng), (b, nb) = scorer.score(r["good"], r.get("context", "")), scorer.score(r["bad"], r.get("context", ""))
        k = r.get("group", "")
        hit[k] += win(g, b)
        base[k] += win(nb, ng)
        n[k] += 1
    groups = {k: hit[k] / n[k] for k in sorted(n)}
    mean = lambda d: sum(d[k] / n[k] for k in n) / len(n)                 # grupların ortalaması
    return {"n": sum(n.values()), "accuracy": mean(hit), "length_baseline": mean(base), "chance": 0.5, "groups": groups,
            "groups_length_baseline": {k: base[k] / n[k] for k in sorted(n)}}


def minimal_pairs(scorer: Scorer, folder: str, limit: Optional[int] = None) -> dict:
    """TurBLiMP: her olgu (phenomenon) için ayrı doğruluk. limit: olgu başına en çok bu kadar çift."""
    files = sorted(glob.glob(os.path.join(folder, "*.csv")))
    if not files:
        raise FileNotFoundError(folder)
    rows, same = [], 0
    for p in files:
        name = os.path.splitext(os.path.basename(p))[0].replace("augmented_", "")      # olgu adı dosya adından (sütundaki adlar tutarsız)
        with open(p, encoding="utf-8-sig", newline="") as f:
            part = []
            for r in csv.DictReader(f, delimiter=";"):
                if r["good_sentence"] == r["bad_sentence"]:
                    same += 1                                     # veri kusuru: iki cümle aynı, ayırt edilecek bir şey yok
                    continue
                part.append({"good": r["good_sentence"], "bad": r["bad_sentence"], "group": name})
            rows += _sample(part, limit)
    return {**_pairs(scorer, rows), "skipped_identical": same}


def preference(scorer: Scorer, path: str) -> dict:
    """{"prompt","chosen","rejected"} satırları: soru bağlam olur, iki cevap puanlanır."""
    return _pairs(scorer, [{"context": r["prompt"], "good": " " + r["chosen"], "bad": " " + r["rejected"]} for r in _jsonl(path)])


def multiple_choice(scorer: Scorer, items: List[dict], limit: Optional[int] = None) -> dict:
    """items: {context, options, answer (0'dan sıra), group?}. Her seçenek bağlamın devamı olarak puanlanır.
    accuracy: toplam log-olasılığı en yüksek seçenek; accuracy_norm: bayt başına ortalaması en yüksek seçenek (uzun seçeneği cezalandırmaz)."""
    items = _sample(items, limit)
    hit, hitn, n = defaultdict(int), 0, defaultdict(int)
    for it in items:
        lp = [scorer.score(" " + o, it["context"])[0] for o in it["options"]]
        norm = [v / len(o.encode("utf-8")) for v, o in zip(lp, it["options"])]
        g = it.get("group", "")
        hit[g] += int(max(range(len(lp)), key=lp.__getitem__) == it["answer"])
        hitn += int(max(range(len(norm)), key=norm.__getitem__) == it["answer"])
        n[g] += 1
    total = sum(n.values())
    out = {"n": total, "accuracy": sum(hit.values()) / total, "accuracy_norm": hitn / total,
           "chance": sum(1 / len(it["options"]) for it in items) / total}
    if len(n) > 1:
        out["groups"] = {k: hit[k] / n[k] for k in sorted(n)}
    return out


def belebele(scorer: Scorer, path: str, limit: Optional[int] = None) -> dict:
    items = [{"context": r["flores_passage"] + "\nSoru: " + r["question"] + "\nCevap:",
              "options": [r["mc_answer1"], r["mc_answer2"], r["mc_answer3"], r["mc_answer4"]], "answer": int(r["correct_answer_num"]) - 1} for r in _jsonl(path)]
    return multiple_choice(scorer, items, limit)


def tr_mmlu(scorer: Scorer, path: str, limit: Optional[int] = None) -> dict:
    items = [{"context": "Soru: " + r["soru"] + "\nCevap:", "options": r["secenekler"], "answer": int(r["cevap"]), "group": r["bolum"]} for r in _jsonl(path)]
    return multiple_choice(scorer, items, limit)


def generation(model, encode: Callable[[str], List[int]], decode: Callable[[List[int]], str], prompts: List[str],
               max_new_tokens: int = 60, temperature: float = 0.8, top_k: Optional[int] = 40, seed: int = 0) -> dict:
    """Her başlangıcı devam ettirir. distinct_n: farklı n-gram / toplam n-gram (1'e yakın: çeşitli; düşük: kendini tekrarlıyor).
    repeat_3: daha önce geçmiş 3-gram'ların oranı (yüksek: döngüye girmiş)."""
    torch.manual_seed(seed)
    device = next(model.parameters()).device
    samples, words_all = [], []
    rep, tri = 0, 0
    for p in prompts:
        ids = list(encode(p))[-model.context_length:]
        out = model.generate(torch.tensor(ids, dtype=torch.long, device=device), max_new_tokens, temperature=temperature, top_k=top_k).tolist()
        text = decode(out[len(ids):])
        samples.append({"prompt": p, "output": text})
        words = text.split()
        words_all.append(words)
        seen = set()
        for i in range(len(words) - 2):
            g = tuple(words[i:i + 3])
            rep += g in seen
            seen.add(g)
            tri += 1

    def distinct(k: int) -> float:
        grams = [tuple(w[i:i + k]) for w in words_all for i in range(len(w) - k + 1)]
        return len(set(grams)) / len(grams) if grams else 0.0

    return {"n": len(prompts), "distinct_1": distinct(1), "distinct_2": distinct(2), "repeat_3": rep / tri if tri else 0.0, "samples": samples}
