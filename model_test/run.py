"""
Bütün testleri bir modelde çalıştırır, tabloyu yazdırır, sonucu JSON olarak kaydeder.

  python -m model_test.run --ckpt checkpoints/dimag.pt --tokenizer dbpe.json
  python -m model_test.run --ckpt checkpoints/dimag.pt --tokenizer dbpe.json --limit 100 --tests minimal_pairs belebele

Koddan (ör. tuvalden):  run_all(model, encode, decode) → sonuç sözlüğü
Verisi inmemiş test atlanır (python -m model_test.download).
"""

import argparse
import json
import os
import time
from typing import Callable, Dict, List, Optional

from . import tasks
from .scoring import Scorer

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
ROOT = os.path.dirname(HERE)
TESTS = ["perplexity", "minimal_pairs", "preference", "belebele", "tr_mmlu", "generation"]


def run_all(model, encode: Callable[[str], List[int]], decode: Optional[Callable[[List[int]], str]] = None, tests: Optional[List[str]] = None,
            limit: Optional[int] = None, text: Optional[str] = None, log: Callable[[str], None] = print) -> Dict[str, dict]:
    """limit: test başına (TurBLiMP'te olgu başına) en çok bu kadar soru. text: perplexity metni (verilmezse Belebele parçaları)."""
    scorer = Scorer(model, encode)
    bele = os.path.join(DATA, "belebele_tur.jsonl")
    with open(os.path.join(HERE, "prompts.txt"), encoding="utf-8") as f:
        prompts = [line.strip() for line in f if line.strip()]
    jobs = {
        "perplexity": (text or bele, lambda: tasks.perplexity(scorer, text or bele)),
        "minimal_pairs": (os.path.join(DATA, "turblimp"), lambda: tasks.minimal_pairs(scorer, os.path.join(DATA, "turblimp"), limit)),
        "preference": (os.path.join(ROOT, "data", "pref_pairs.jsonl"), lambda: tasks.preference(scorer, os.path.join(ROOT, "data", "pref_pairs.jsonl"))),
        "belebele": (bele, lambda: tasks.belebele(scorer, bele, limit)),
        "tr_mmlu": (os.path.join(DATA, "tr_mmlu.jsonl"), lambda: tasks.tr_mmlu(scorer, os.path.join(DATA, "tr_mmlu.jsonl"), limit)),
        "generation": (None, lambda: tasks.generation(model, encode, decode, prompts)),
    }
    out: Dict[str, dict] = {}
    for name in tests or TESTS:
        need, fn = jobs[name]
        if need is not None and not os.path.exists(need):
            out[name] = {"skipped": f"veri yok: {need}"}
        elif name == "generation" and decode is None:
            out[name] = {"skipped": "decode verilmedi"}
        else:
            t, before = time.time(), scorer.truncated
            out[name] = fn()
            out[name]["seconds"] = round(time.time() - t, 1)
            if scorer.truncated > before:
                out[name]["truncated"] = scorer.truncated - before      # bağlama sığmayıp soldan kırpılan metin sayısı
        log(_line(name, out[name]))
    return out


def _line(name: str, r: dict) -> str:
    if "skipped" in r:
        return f"{name:<14} atlandı ({r['skipped']})"
    if name == "perplexity":
        s = f"kayıp {r['loss']:.4f} · perplexity {r['perplexity']:,.1f} · {r['bits_per_byte']:.3f} bit/bayt · {r['tokens']:,} token"
    elif name == "generation":
        s = f"distinct-1 {r['distinct_1']:.2f} · distinct-2 {r['distinct_2']:.2f} · tekrar-3 {r['repeat_3']:.2f}"
    else:
        s = f"doğruluk %{100 * r['accuracy']:.1f} (şans %{100 * r['chance']:.0f}) · {r['n']:,} soru"
        if "length_baseline" in r:
            s += f" · kısa-kazanır taban %{100 * r['length_baseline']:.1f}"
        if "accuracy_norm" in r:
            s += f" · normalize %{100 * r['accuracy_norm']:.1f}"
    if r.get("truncated"):
        s += f" · {r['truncated']:,} metin bağlama sığmadı"
    return f"{name:<14} {s} · {r['seconds']} sn"


def load_tokenizer(path: str):
    """DBPE dosyası ya da Hugging Face tokenizers dosyası (tokenizer.json) → (encode, decode)."""
    with open(path, encoding="utf-8") as f:
        kind = json.load(f)
    if "model" in kind:                                       # tokenizers kütüphanesinin biçimi
        from dimag.tokenizer import load_bpe
        tok = load_bpe(path)
        return (lambda s: tok.encode(s).ids), tok.decode
    from dimag.dbpe import DBPE
    tok = DBPE.load(path)
    return tok.encode, tok.decode


def main(argv: Optional[List[str]] = None) -> str:
    import torch
    from dimag.dimagtrainer import DimagTrainer
    p = argparse.ArgumentParser(description="Model testleri")
    p.add_argument("--ckpt", required=True, help="DimagTrainer.save ile yazılmış dosya")
    p.add_argument("--tokenizer", required=True, help="modelin eğitildiği tokenizer (DBPE ya da tokenizer.json)")
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--tests", nargs="+", choices=TESTS)
    p.add_argument("--limit", type=int, help="test başına en çok soru (hızlı deneme için)")
    p.add_argument("--text", help="perplexity için metin dosyası (verilmezse Belebele parçaları)")
    p.add_argument("--out", help="sonuç JSON yolu (verilmezse model_test/results/<ckpt adı>.json)")
    a = p.parse_args(argv)

    model = DimagTrainer.load_model(a.ckpt, a.device)
    encode, decode = load_tokenizer(a.tokenizer)
    n_params = sum(q.numel() for q in model.parameters())
    print(f"model: {a.ckpt} · {n_params:,} parametre · vocab {model.vocab_size:,} · bağlam {model.context_length} · aygıt {a.device}")
    results = run_all(model, encode, decode, a.tests, a.limit, a.text)
    out = a.out or os.path.join(HERE, "results", os.path.splitext(os.path.basename(a.ckpt))[0] + ".json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"ckpt": a.ckpt, "tokenizer": a.tokenizer, "n_params": n_params, "vocab_size": model.vocab_size,
                   "context_length": model.context_length, "limit": a.limit, "results": results}, f, ensure_ascii=False, indent=1)
    print(f"sonuç -> {out}")
    return out


if __name__ == "__main__":
    main()
