"""
Tokenizer katmanı: gerçek eğitim için HF `tokenizers` ByteLevel BPE (train_bpe / load_bpe, referans) ve token_stats.
Elle yazılmış tokenizer + vocab DBPE'dir: dimag/dbpe.py. id -> vektör dimag/dembedding.py'dedir.
"""

from collections import Counter
from typing import Sequence

from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders

SPECIAL_TOKENS = ["<pad>", "<unk>", "<sos>", "<eos>"]   # BPE eğitimi ve DBPE bunları kullanır


def token_stats(text: str, tokens: Sequence[str], unk: str = "<unk>", top: int = 5) -> dict:
    """Bir metnin token istatistikleri (hangi tokenizer olursa olsun): boyut, sıkıştırma, benzersiz/<unk>, en uzun ve en sık token'lar."""
    counts = Counter(tokens)
    n = len(tokens)
    return {
        "n_chars": len(text),
        "n_tokens": n,
        "chars_per_token": round(len(text) / n, 2) if n else 0,   # büyüdükçe daha iyi sıkıştırma
        "distinct": len(counts),
        "unk": counts.get(unk, 0),
        "longest": max(counts, key=len) if counts else None,
        "most_common": [f"{t} ×{c}" for t, c in counts.most_common(top)],
    }


# ============================================================
#  Gerçek eğitim için BPE (HF tokenizers)
# ============================================================
def train_bpe(files: Sequence[str], vocab_size: int = 16000, out_path: str = "tokenizer.json", min_frequency: int = 0) -> Tokenizer:
    """Corpus dosyaları üstünde ByteLevel BPE eğitir ve JSON'a kaydeder."""
    tok = Tokenizer(models.BPE(unk_token="<unk>"))
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=True)
    tok.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        min_frequency=min_frequency,
        special_tokens=SPECIAL_TOKENS,
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=True,
    )
    tok.train(list(files), trainer)
    tok.save(out_path)
    print(f"BPE tokenizer egitildi: {tok.get_vocab_size()} token -> '{out_path}'")
    return tok


def load_bpe(path: str = "tokenizer.json") -> Tokenizer:
    return Tokenizer.from_file(path)
