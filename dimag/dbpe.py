"""
DBPE: vocab + tokenizer tek sınıfta (kütüphanesiz, elle yazılmış bayt düzeyinde BPE).

Eski DVocab (dimag/vocab.py) ve DTokenizer'ın yerini alır. HF ByteLevel BPE (train_bpe/load_bpe) dimag/tokenizer.py'de
referans olarak durur; bu sınıfın eğitimi, kodlaması ve sözlüğü baştan sona burada görülebilir.
"""

import heapq
import json
import re
from collections import Counter, defaultdict
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from .tokenizer import SPECIAL_TOKENS


def _readable(token: bytes) -> str:
    try:
        return token.decode("utf-8")
    except UnicodeDecodeError:
        return "".join(f"\\x{b:02x}" for b in token)


class DBPE:
    """
    Bayt düzeyinde BPE. Fikir HF ByteLevel BPE ile aynı, kod baştan sona görülebilir:
      id düzeni : [özel tokenlar] + [256 bayt] + [merge'lerin sonuçları, eğitim sırasıyla]
      eğitim    : metni ön-bölme regex'iyle parçala → parça sıklıklarını say → en sık komşu çifti
                  yeni token yap → tekrarla (eşitlikte küçük id çifti kazanır: sonuç deterministik)
      kodlama   : parçayı baytlara böl → en düşük sıralı (en eski) merge'ü uygula → merge kalmayana kadar
    Özel tokenlar metinden çözümlenmez (encode onları üretmez); yalnız id olarak vardır.

    Eski DVocab (sözlük kurma, token <-> id, json) ile DTokenizer'ın (encode/decode) birleşimidir: BPE'de sözlük
    merge'lerin sonucudur, ikisi ayrılmaz. Sözlük okunur metin olarak sunulur (token_ids, vocab_json); tek başına
    geçerli UTF-8 olmayan token (çok baytlı karakterin parçası) \\xNN biçiminde gösterilir.
    """

    # \p{L} Python re'de yok: [^\W\d_] = harf. Baştaki boşluk kelimeye yapışır, rakamlar tek tek, noktalama ayrı.
    PRETOKENIZE = r" ?[^\W\d_]+| ?\d| ?[^\s\w]+|\s+(?!\S)|\s+"
    N_BYTES = 256

    def __init__(self, data_path: str = "", vocab_json_path: str = "", vocab_size: int = 512, min_count: int = 2,
                 min_token_count: int = 0, replace_with: str = "<unk>"):
        self.data_path = data_path                  # build()'in okuduğu metin dosyası
        self.vocab_json_path = vocab_json_path      # build()'in yazdığı (save/load'un okuduğu) dosya
        self.target_vocab_size = vocab_size         # build() için hedef (vocab_size özelliği ise gerçek boyuttur)
        self.min_count = min_count                  # eğitim: bundan az geçen çift birleştirilmez
        self.min_token_count = min_token_count      # filtre: eğitim metninde bundan az geçen token encode'da değiştirilir (0 = filtre yok)
        self.replace_with = replace_with            # değiştirilen tokenin yerine konan token (vocab'da olmalı)
        self.specials: List[str] = list(SPECIAL_TOKENS)
        self.merges: List[Tuple[int, int]] = []     # sıra = öncelik; i. merge'ün sonucu id = len(specials)+256+i
        self.merge_counts: List[int] = []           # merge yapıldığı andaki çift sıklığı
        self.token_counts: List[int] = []           # eğitim örneğinde id başına sıklık (eğitimden sonra dolar)
        self._rx = re.compile(self.PRETOKENIZE)
        self._build()

    # ---------- yapı ----------
    def _build(self) -> None:
        self.vocab: List[bytes] = [s.encode("utf-8") for s in self.specials] + [bytes([i]) for i in range(self.N_BYTES)]
        self._rank: Dict[Tuple[int, int], int] = {}
        self._cache: Dict[str, List[int]] = {}
        for rank, (a, b) in enumerate(self.merges):
            self.vocab.append(self.vocab[a] + self.vocab[b])
            self._rank[(a, b)] = rank

    @property
    def byte_base(self) -> int:
        """İlk bayt tokenının id'si (özel tokenlardan hemen sonra)."""
        return len(self.specials)

    @property
    def vocab_size(self) -> int:
        return len(self.vocab)

    # ---------- eğitim ----------
    def train(self, texts: Iterable[str], vocab_size: int, min_count: int = 2) -> None:
        """texts üstünde merge öğrenir; vocab_size'a ya da en sık çift min_count'tan azalana kadar sürer."""
        base = self.byte_base
        words = Counter(m.group() for t in texts for m in self._rx.finditer(t))
        seqs = [[base + b for b in w.encode("utf-8")] for w in words]
        freqs = list(words.values())

        pairs: Counter = Counter()
        where: Dict[Tuple[int, int], set] = defaultdict(set)
        for i, s in enumerate(seqs):
            for p in zip(s, s[1:]):
                pairs[p] += freqs[i]
                where[p].add(i)
        heap = [(-c, a, b) for (a, b), c in pairs.items()]
        heapq.heapify(heap)

        self.merges, self.merge_counts = [], []
        self._build()
        while len(self.vocab) < vocab_size:
            best = None
            while heap:  # bayat kayıtları atla (sayı sonradan değişmiş olabilir)
                negc, a, b = heapq.heappop(heap)
                if pairs.get((a, b), 0) == -negc:
                    best = (a, b, -negc)
                    break
            if best is None or best[2] < min_count:
                break
            a, b, count = best
            new_id = len(self.vocab)
            self.merges.append((a, b))
            self.merge_counts.append(count)
            self.vocab.append(self.vocab[a] + self.vocab[b])
            self._rank[(a, b)] = len(self.merges) - 1

            changed = set()
            for i in where.pop((a, b)):
                old, f = seqs[i], freqs[i]
                new, j = [], 0
                while j < len(old):
                    if j < len(old) - 1 and old[j] == a and old[j + 1] == b:
                        new.append(new_id)
                        j += 2
                    else:
                        new.append(old[j])
                        j += 1
                if new == old:
                    continue
                for p in zip(old, old[1:]):
                    pairs[p] -= f
                    changed.add(p)
                for p in zip(new, new[1:]):
                    pairs[p] += f
                    where[p].add(i)
                    changed.add(p)
                seqs[i] = new
            for p in changed:
                if pairs[p] > 0:
                    heapq.heappush(heap, (-pairs[p], p[0], p[1]))
                else:
                    del pairs[p]

        # eğitim örneğinde her tokenın sıklığı (frekans/Zipf görünümü için)
        self.token_counts = [0] * len(self.vocab)
        for s, f in zip(seqs, freqs):
            for t in s:
                self.token_counts[t] += f
        self._cache.clear()

    # ---------- kodlama / çözme ----------
    def _encode_chunk(self, chunk: str) -> List[int]:
        hit = self._cache.get(chunk)
        if hit is not None:
            return hit
        ids = [self.byte_base + b for b in chunk.encode("utf-8")]
        while len(ids) > 1:
            best_rank, best = None, None
            for p in zip(ids, ids[1:]):
                r = self._rank.get(p)
                if r is not None and (best_rank is None or r < best_rank):
                    best_rank, best = r, p
            if best is None:
                break
            new_id = self.byte_base + self.N_BYTES + best_rank
            out, j = [], 0
            while j < len(ids):
                if j < len(ids) - 1 and (ids[j], ids[j + 1]) == best:
                    out.append(new_id)
                    j += 2
                else:
                    out.append(ids[j])
                    j += 1
            ids = out
        self._cache[chunk] = ids
        return ids

    def rare_ids(self) -> set:
        """Filtreye takılan id'ler: eğitim metninde min_token_count'tan az geçenler (hiç geçmeyenler dahil). Özel tokenlar hariç."""
        if self.min_token_count <= 0:
            return set()
        if not self.token_counts:
            raise ValueError("token sayıları yok: filtre için önce build()/train() gerekli")
        return {i for i in range(self.byte_base, len(self.vocab)) if self.token_counts[i] < self.min_token_count}

    def _replacement_id(self) -> int:
        idx = self.vocab_to_id(self.replace_with)
        if idx is None:
            raise ValueError(f"replace_with vocab'da yok: {self.replace_with!r}")
        return idx

    def _encode_raw(self, text: str) -> List[int]:
        return [i for m in self._rx.finditer(text) for i in self._encode_chunk(m.group())]

    def encode(self, text: str, add_special: bool = False) -> List[int]:
        """Filtre açıksa (min_token_count > 0) seyrek tokenler replace_with'in id'siyle değiştirilir; decode edilince asıl metin geri gelmez."""
        ids = self._encode_raw(text)
        rare = self.rare_ids()
        if rare:
            rep = self._replacement_id()
            ids = [rep if i in rare else i for i in ids]
        if add_special:
            ids = [self.specials.index("<sos>")] + ids + [self.specials.index("<eos>")]
        return ids

    def encode_offsets(self, text: str) -> List[Tuple[int, int, int]]:
        """(id, başlangıç, bitiş) — konumlar metindeki karakter indeksidir. Bölünmüş çok baytlı karakterde
        token, karakterin tamamını kapsar (iki token aynı karakteri paylaşabilir)."""
        out = []
        for m in self._rx.finditer(text):
            chunk = m.group()
            char_of_byte = [k for k, ch in enumerate(chunk) for _ in ch.encode("utf-8")]
            pos = 0
            for i in self._encode_chunk(chunk):
                n = len(self.vocab[i])
                out.append((i, m.start() + char_of_byte[pos], m.start() + char_of_byte[pos + n - 1] + 1))
                pos += n
        return out

    def decode(self, ids: Sequence[int], skip_special: bool = True) -> str:
        parts = [self.vocab[i] for i in ids if not (skip_special and i < self.byte_base)]
        return b"".join(parts).decode("utf-8", errors="replace")

    # ---------- sözlük görünümü (eski DVocab arayüzü) ----------
    @property
    def token_ids(self) -> Dict[str, int]:
        """token (okunur metin) -> id. (self.vocab bayt listesidir: id -> bayt.)"""
        out: Dict[str, int] = {}
        for i, tok in enumerate(self.vocab):
            key = _readable(tok)
            out[key if key not in out else f"{key}#{i}"] = i
        return out

    @property
    def index_to_word(self) -> Dict[int, str]:
        return {i: t for t, i in self.token_ids.items()}

    @property
    def unk_id(self) -> int:
        """Bayt düzeyinde her metin kodlanabildiği için <unk> üretilmez; yine de id'si ayrılmıştır."""
        return self.specials.index("<unk>")

    def vocab_to_id(self, token: str) -> Optional[int]:
        """Token'ın id'si; vocab'da yoksa None."""
        return self.token_ids.get(token)

    def id_to_vocab(self, idx: int) -> Optional[str]:
        """Id'nin token'ı; vocab'da yoksa None."""
        return _readable(self.vocab[idx]) if 0 <= idx < len(self.vocab) else None

    @property
    def vocab_json(self) -> str:
        return json.dumps(self.token_ids, ensure_ascii=False, indent=2)

    @property
    def n_tokens(self) -> int:
        """Eğitim metninin toplam token sayısı (tüm tokenlerin geçiş sayılarının toplamı)."""
        return sum(self.token_counts)

    def count_tokens(self, text: Optional[str] = None) -> Dict[str, int]:
        """Her tokenin kaç kez geçtiği: okunur token -> sayı, en sık olan önce, hiç geçmeyenler yok.
        text verilmezse eğitim metninin sayımı (token_counts); verilirse o metin kodlanıp sayılır."""
        counts = self.token_counts if text is None else Counter(self._encode_raw(text))
        names = self.index_to_word
        items = counts.items() if isinstance(counts, Counter) else enumerate(counts)
        return {names[i]: int(c) for i, c in sorted(items, key=lambda kv: (-kv[1], kv[0])) if c}

    def build(self) -> None:
        """data_path'teki metinden merge'leri öğrenir, vocab_json_path'e yazar."""
        with open(self.data_path, "r", encoding="utf-8") as f:
            text = f.read()
        self.train([text], self.target_vocab_size, self.min_count)
        self.save(self.vocab_json_path)
        print(f"BPE olusturuldu: {self.vocab_size} token ({len(self.merges)} merge) -> '{self.vocab_json_path}'")

    # ---------- kaydet / yükle ----------
    def save(self, path: str) -> None:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"specials": self.specials, "pretokenize": self.PRETOKENIZE, "merges": [list(m) for m in self.merges],
                       "merge_counts": self.merge_counts, "token_counts": self.token_counts,
                       "min_token_count": self.min_token_count, "replace_with": self.replace_with}, f, ensure_ascii=False)

    @classmethod
    def load(cls, path: str) -> "DBPE":
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if d["pretokenize"] != cls.PRETOKENIZE:  # farklı regex ile eğitilmiş merge'ler bu kodla yanlış bölünür
            raise ValueError("dosya başka bir ön-bölme regex'iyle eğitilmiş")
        obj = cls(vocab_json_path=path)
        obj.specials = list(d["specials"])
        obj.merges = [tuple(m) for m in d["merges"]]
        obj.merge_counts = d["merge_counts"]
        obj.token_counts = d["token_counts"]
        obj.min_token_count = d.get("min_token_count", 0)
        obj.replace_with = d.get("replace_with", "<unk>")
        obj._build()
        return obj
