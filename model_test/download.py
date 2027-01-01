"""
Test verilerini model_test/data altına indirir (depoya girmez; kaynaklar ve lisanslar README.md'de).

  python -m model_test.download            # TurBLiMP + Belebele (açık), TR-MMLU (Hugging Face girişi varsa)
"""

import json
import os
import urllib.request

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")

TURBLIMP_LIST = "https://api.github.com/repos/ezgibasar/TurBLiMP/contents/data/base"
BELEBELE = ("facebook/belebele", "data/tur_Latn.jsonl")   # (veri seti, dosya)
TR_MMLU = ("alibayram/turkish_mmlu", "mmlu")      # (veri seti, bölüm): 62 bölüm × 100 soru


def _get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "dimag-model-test"})) as r:
        return r.read()


def turblimp() -> str:
    out = os.path.join(DATA, "turblimp")
    os.makedirs(out, exist_ok=True)
    files = [f for f in json.loads(_get(TURBLIMP_LIST)) if f["name"].endswith(".csv")]
    for f in files:
        with open(os.path.join(out, f["name"]), "wb") as w:
            w.write(_get(f["download_url"]))
    print(f"TurBLiMP: {len(files)} dosya -> {out}")
    return out


def belebele() -> str:
    import shutil
    from huggingface_hub import hf_hub_download
    os.makedirs(DATA, exist_ok=True)
    out = os.path.join(DATA, "belebele_tur.jsonl")
    shutil.copyfile(hf_hub_download(BELEBELE[0], BELEBELE[1], repo_type="dataset"), out)
    print(f"Belebele (tur_Latn) -> {out}")
    return out


def tr_mmlu() -> str:
    """Kapılı veri seti: önce huggingface.co/datasets/alibayram/turkish_mmlu sayfasında erişim iste (otomatik onay), sonra `hf auth login`."""
    from datasets import load_dataset
    ds = load_dataset(TR_MMLU[0], split=TR_MMLU[1])
    os.makedirs(DATA, exist_ok=True)
    out = os.path.join(DATA, "tr_mmlu.jsonl")
    with open(out, "w", encoding="utf-8") as w:
        for r in ds:
            w.write(json.dumps({k: r[k] for k in ("bolum", "konu", "soru", "cevap", "secenekler")}, ensure_ascii=False) + "\n")
    print(f"TR-MMLU: {len(ds)} soru -> {out}")
    return out


if __name__ == "__main__":
    turblimp()
    belebele()
    try:
        tr_mmlu()
    except Exception as e:                       # giriş yok / erişim istenmemiş: diğer testler yine çalışır
        print(f"TR-MMLU indirilemedi ({type(e).__name__}: {str(e)[:200]})\n  -> {tr_mmlu.__doc__}")
