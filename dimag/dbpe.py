"""
DBPE: vocab + tokenizer tek sınıfta (kütüphanesiz, elle yazılmış bayt düzeyinde BPE).

Eski DVocab (dimag/vocab.py) ve DTokenizer'ın yerini alır. HF ByteLevel BPE (train_bpe/load_bpe) dimag/tokenizer.py'de
referans olarak durur; bu sınıfın eğitimi, kodlaması ve sözlüğü baştan sona burada görülebilir.
"""

import heapq
import json
import re
from collections import Counter, defaultdict
from typing import Dict, Iterator, List, Optional, Sequence, Tuple

from .tokenizer import SPECIAL_TOKENS


def _readable(token: bytes) -> str:
    try:
        return token.decode("utf-8")
    except UnicodeDecodeError:
        return "".join(f"\\x{b:02x}" for b in token)


class DBPE:
    """
    Bayt düzeyinde BPE. Fikir HF ByteLevel BPE ile aynı, kod baştan sona görülebilir:
      id düzeni : [özel tokenlar] + [işaret tokenleri] + [256 bayt] + [merge'lerin sonuçları, eğitim sırasıyla]
      eğitim    : metni ön-bölme regex'iyle parçala → parça sıklıklarını say → en sık komşu çifti
                  yeni token yap → tekrarla (eşitlikte küçük id çifti kazanır: sonuç deterministik)
      kodlama   : parçayı baytlara böl → en düşük sıralı (en eski) merge'ü uygula → merge kalmayana kadar
    Özel tokenlar (<pad>, <unk>, <sos>, <eos>) metinden çözümlenmez (encode onları üretmez); yalnız id olarak vardır.
    İşaret tokenleri (markers; ör. <tool_call>) ise metnin parçasıdır: metinde geçtikleri yerde tek id olurlar,
    merge'lere karışmazlar, decode'da metin olarak geri gelirler ve seyrek token filtresine takılmazlar.

    Eski DVocab (sözlük kurma, token <-> id, json) ile DTokenizer'ın (encode/decode) birleşimidir: BPE'de sözlük
    merge'lerin sonucudur, ikisi ayrılmaz. Sözlük okunur metin olarak sunulur (token_ids, vocab_json); tek başına
    geçerli UTF-8 olmayan token (çok baytlı karakterin parçası) \\xNN biçiminde gösterilir.
    """

    # \p{L} Python re'de yok: [^\W\d_] = harf. Baştaki boşluk kelimeye yapışır, rakamlar tek tek, noktalama ayrı (alt çizgi noktalama sayılır).
    PRETOKENIZE = r" ?[^\W\d_]+| ?\d| ?(?:[^\s\w]|_)+|\s+(?!\S)|\s+"
    N_BYTES = 256
    # Varsayılan işaret tokenleri (kurucuda markers ile değiştirilir; markers=() hepsini kapatır).
    #   <|im_start|>rol ... <|im_end|>   : sohbette konuşmacının başı / sözünün sonu (rol adı düz metin: user, assistant, ...)
    #   <tool_call> ... </tool_call>     : araç çağrısı
    # NOT (deney): rol işaretleri kapatılıp (markers yalnız tool_call) aynı sohbet verisiyle eğitilince modelin nasıl
    # davrandığına bakılacak: cevabın sonunda duruyor mu, kullanıcının yerine yazmaya devam ediyor mu.
    MARKERS = ("<|im_start|>", "<|im_end|>", "<tool_call>", "</tool_call>")

    def __init__(self, data_path: str = "", save_vocab_json_path: str = "", vocab_size: int = 512, min_count: int = 2,
                 min_token_count: int = 0, replace_with: str = "<unk>", markers: Sequence[str] = MARKERS):
        self.data_path = data_path                  # build()'in okuduğu metin dosyası
        self.save_vocab_json_path = save_vocab_json_path  # build()'in yazdığı (save/load'un okuduğu) dosya
        self.target_vocab_size = vocab_size         # build() için hedef (vocab_size özelliği ise gerçek boyuttur)
        self.min_count = min_count                  # eğitim: bundan az geçen çift birleştirilmez
        self.min_token_count = min_token_count      # filtre: eğitim metninde bundan az geçen token encode'da değiştirilir (0 = filtre yok)
        self.replace_with = replace_with            # değiştirilen tokenin yerine konan token (vocab'da olmalı)
        self.specials: List[str] = list(SPECIAL_TOKENS)
        self.markers: List[str] = list(markers)     # metinde tek id olan tokenler; eğitimden sonra değiştirilmez (id'ler kayar)
        self.merges: List[Tuple[int, int]] = []     # sıra = öncelik; i. merge'ün sonucu id = byte_base+256+i
        self.merge_counts: List[int] = []           # merge yapıldığı andaki çift sıklığı
        self.token_counts: List[int] = []           # eğitim örneğinde id başına sıklık (eğitimden sonra dolar)
        self._rx = re.compile(self.PRETOKENIZE)
        self._build()

    # ---------- yapı ----------
    def _build(self) -> None:
        self.vocab: List[bytes] = [s.encode("utf-8") for s in self.specials + self.markers] + [bytes([i]) for i in range(self.N_BYTES)]
        self._rank: Dict[Tuple[int, int], int] = {}
        self._cache: Dict[str, List[int]] = {}
        self._marker_ids: Dict[str, int] = {m: len(self.specials) + k for k, m in enumerate(self.markers)}
        # uzun olan önce: biri ötekinin başıysa uzun olan eşleşsin
        self._marker_rx = re.compile("|".join(re.escape(m) for m in sorted(self.markers, key=len, reverse=True))) if self.markers else None
        self._forget()
        for rank, (a, b) in enumerate(self.merges):
            self.vocab.append(self.vocab[a] + self.vocab[b])
            self._rank[(a, b)] = rank

    def _forget(self) -> None:
        """Sözlükten / sayılardan türetilen tabloları unutur (sözlük ya da token_counts değişince çağrılır)."""
        self._ids: Optional[Dict[str, int]] = None           # token_ids
        self._names: Optional[Dict[int, str]] = None         # index_to_word
        self._rare: Optional[Tuple[int, set]] = None         # (min_token_count, rare_ids)

    @property
    def byte_base(self) -> int:
        """İlk bayt tokenının id'si (özel ve işaret tokenlerinden hemen sonra)."""
        return len(self.specials) + len(self.markers)

    def _split(self, text: str) -> Iterator[Tuple[int, str, Optional[int]]]:
        """(başlangıç, parça, işaret id'si ya da None): metin önce işaret tokenlerinden, kalanı ön-bölme regex'iyle bölünür."""
        pos = 0
        for mk in (self._marker_rx.finditer(text) if self._marker_rx else ()):
            for m in self._rx.finditer(text, pos, mk.start()):
                yield m.start(), m.group(), None
            yield mk.start(), mk.group(), self._marker_ids[mk.group()]
            pos = mk.end()
        for m in self._rx.finditer(text, pos):
            yield m.start(), m.group(), None

    @property
    def vocab_size(self) -> int:
        return len(self.vocab)

    # ---------- eğitim ----------
    def train(self) -> None:
        """data_path'teki metinde merge öğrenir; target_vocab_size'a ya da en sık çift min_count'tan azalana kadar sürer."""
        with open(self.data_path, "r", encoding="utf-8") as f:
            text = f.read()
        vocab_size, min_count = self.target_vocab_size, self.min_count
        base = self.byte_base
        words: Counter = Counter()
        marker_counts: Counter = Counter()      # işaret tokenleri merge'e girmez, yalnız sayılır
        for _, chunk, mid in self._split(text):
            if mid is None:
                words[chunk] += 1
            else:
                marker_counts[mid] += 1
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
        for mid, c in marker_counts.items():
            self.token_counts[mid] = c
        self._cache.clear()
        self._forget()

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
        """Filtreye takılan id'ler: eğitim metninde min_token_count'tan az geçenler (hiç geçmeyenler dahil). Özel ve işaret tokenleri hariç."""
        if self.min_token_count <= 0:
            return set()
        if not self.token_counts:
            raise ValueError("token sayıları yok: filtre için önce build()/train() gerekli")
        if self._rare is None or self._rare[0] != self.min_token_count:
            self._rare = (self.min_token_count, {i for i in range(self.byte_base, len(self.vocab)) if self.token_counts[i] < self.min_token_count})
        return self._rare[1]

    def _replacement_id(self) -> int:
        idx = self.vocab_to_id(self.replace_with)
        if idx is None:
            raise ValueError(f"replace_with vocab'da yok: {self.replace_with!r}")
        return idx

    def _encode_raw(self, text: str) -> List[int]:
        out: List[int] = []
        for _, chunk, mid in self._split(text):
            if mid is None:
                out.extend(self._encode_chunk(chunk))
            else:
                out.append(mid)
        return out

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
        for start, chunk, mid in self._split(text):
            if mid is not None:
                out.append((mid, start, start + len(chunk)))
                continue
            char_of_byte = [k for k, ch in enumerate(chunk) for _ in ch.encode("utf-8")]
            pos = 0
            for i in self._encode_chunk(chunk):
                n = len(self.vocab[i])
                out.append((i, start + char_of_byte[pos], start + char_of_byte[pos + n - 1] + 1))
                pos += n
        return out

    def decode(self, ids: Sequence[int], skip_special: bool = True) -> str:
        parts = [self.vocab[i] for i in ids if not (skip_special and i < len(self.specials))]  # işaret tokenleri metindir, atlanmaz
        return b"".join(parts).decode("utf-8", errors="replace")

    # ---------- sözlük görünümü (eski DVocab arayüzü) ----------
    @property
    def token_ids(self) -> Dict[str, int]:
        """token (okunur metin) -> id. (self.vocab bayt listesidir: id -> bayt.) Tablo bir kez kurulur; değiştirmeyin."""
        if self._ids is None:
            out: Dict[str, int] = {}
            for i, tok in enumerate(self.vocab):
                key = _readable(tok)
                out[key if key not in out else f"{key}#{i}"] = i
            self._ids = out
        return self._ids

    @property
    def index_to_word(self) -> Dict[int, str]:
        if self._names is None:
            self._names = {i: t for t, i in self.token_ids.items()}
        return self._names

    @property
    def unk_id(self) -> int:
        """Bayt düzeyinde her metin kodlanabildiği için <unk> üretilmez; yine de id'si ayrılmıştır."""
        return self.specials.index("<unk>")

    def vocab_to_id(self, token: str) -> Optional[int]:
        """Token'ın id'si; vocab'da yoksa None."""
        return self.token_ids.get(token)

    def id_to_vocab(self, idx: int, metin: str) -> Optional[str]:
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
        text verilmezse eğitim metninin sayımı (token_counts); verilirse o metin kodlanıp sayılır.
        Filtre açıksa (min_token_count > 0) encode() ile aynı görünüm: seyrek tokenlerin sayısı replace_with'e eklenir."""
        counts = Counter(dict(enumerate(self.token_counts)) if text is None else self._encode_raw(text))
        rare = self.rare_ids()
        if rare:
            rep = self._replacement_id()
            for i in rare:
                counts[rep] += counts.pop(i, 0)
        names = self.index_to_word
        items = counts.items()
        return {names[i]: int(c) for i, c in sorted(items, key=lambda kv: (-kv[1], kv[0])) if c}

    def token_stats(self) -> Dict[str, object]:
        """build()/train() sonrası özet: sözlük boyutu, merge sayısı, eğitim metninin toplam token sayısı,
        metinde geçen / hiç geçmeyen token sayısı ve tokenlerin kendisi (okunur token -> sayı, en sık önce)."""
        if not self.token_counts:
            raise ValueError("token sayıları yok: önce build()/train() gerekli")
        tokens = self.count_tokens()
        return {"vocab_size": self.vocab_size, "merges": len(self.merges), "total": sum(self.token_counts),
                "used": len(tokens), "unused": self.vocab_size - len(tokens), "tokens": tokens}

    def token_stat_graph(self, out_png: str = "token_stats.png", top: int = 30) -> str:
        """Token sayılarının istatistiğini çizer, out_png'ye yazar ve yolunu döndürür. Üç panel:
        sıra–sıklık (Zipf; ortalama ve medyan çizgili), sayıların dağılımı, en sık `top` token.
        Ortalama/medyan metinde geçen tokenler üstünden hesaplanır (hiç geçmeyenler ayrıca yazılır)."""
        import statistics

        import matplotlib
        matplotlib.use("Agg")  # başsız (GUI yok)
        import matplotlib.pyplot as plt

        s = self.token_stats()
        tokens: Dict[str, int] = s["tokens"]
        counts = list(tokens.values())  # en sık önce
        mean, median = statistics.mean(counts), statistics.median(counts)

        fig, ax = plt.subplots(1, 3, figsize=(18, 5))
        ax[0].loglog(range(1, len(counts) + 1), counts, marker=".", linestyle="none", color="tab:blue")
        ax[0].axhline(mean, color="tab:red", linestyle="--", label=f"ortalama {mean:,.1f}")
        ax[0].axhline(median, color="tab:green", linestyle="--", label=f"medyan {median:,.1f}")
        ax[0].set(title="Sıra – sıklık (Zipf)", xlabel="sıra (en sık = 1)", ylabel="geçiş sayısı")
        ax[0].legend()

        edges = [10 ** (k / 4) for k in range(int(4 * len(str(counts[0]))) + 1)]  # 1'den en büyük sayıya, logaritmik kutular
        ax[1].hist(counts, bins=edges, color="tab:blue", edgecolor="white")
        ax[1].axvline(mean, color="tab:red", linestyle="--")
        ax[1].axvline(median, color="tab:green", linestyle="--")
        ax[1].set(xscale="log", title="Sayıların dağılımı", xlabel="geçiş sayısı", ylabel="token sayısı")

        names = list(tokens)[:top][::-1]
        ax[2].barh([repr(n)[1:-1].replace(" ", "␣") for n in names], [tokens[n] for n in names], color="tab:blue")
        ax[2].set(title=f"En sık {len(names)} token", xlabel="geçiş sayısı")
        ax[2].tick_params(axis="y", labelsize=8)

        fig.suptitle(f"sözlük {s['vocab_size']:,} · toplam {s['total']:,} token · geçen {s['used']:,} · hiç geçmeyen {s['unused']:,}"
                     f" · en az {counts[-1]:,} · en çok {counts[0]:,}")
        fig.tight_layout()
        fig.savefig(out_png, dpi=120)
        plt.close(fig)
        return out_png

    def build(self) -> None:
        """data_path'teki metinden merge'leri öğrenir, save_vocab_json_path verildiyse oraya yazar."""
        self.train()
        if self.save_vocab_json_path:   # yol verilmediyse sözlük yalnız bellekte kalır
            self.save(self.save_vocab_json_path)
        print(f"BPE olusturuldu: {self.vocab_size} token ({len(self.merges)} merge)" + (f" -> '{self.save_vocab_json_path}'" if self.save_vocab_json_path else ""))

    # ---------- kaydet / yükle ----------
    def save(self, path: str) -> None:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"specials": self.specials, "markers": self.markers, "pretokenize": self.PRETOKENIZE, "merges": [list(m) for m in self.merges],
                       "merge_counts": self.merge_counts, "token_counts": self.token_counts,
                       "min_token_count": self.min_token_count, "replace_with": self.replace_with}, f, ensure_ascii=False)

    @classmethod
    def load(cls, path: str) -> "DBPE":
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if d["pretokenize"] != cls.PRETOKENIZE:  # farklı regex ile eğitilmiş merge'ler bu kodla yanlış bölünür
            raise ValueError("dosya başka bir ön-bölme regex'iyle eğitilmiş")
        obj = cls(save_vocab_json_path=path)
        obj.specials = list(d["specials"])
        obj.markers = list(d.get("markers", []))   # eski dosyada işaret tokeni yok: id'ler o düzende kalır
        obj.merges = [tuple(m) for m in d["merges"]]
        obj.merge_counts = d["merge_counts"]
        obj.token_counts = d["token_counts"]
        obj.min_token_count = d.get("min_token_count", 0)
        obj.replace_with = d.get("replace_with", "<unk>")
        obj._build()
        return obj
