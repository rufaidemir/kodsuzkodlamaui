"""
Program: bir sınıfın forward()'ını veri olarak tutar ve çalıştırır.

Bir adım = bir işlem: `q = linear(x, Wq)`. Adımlar sırayla çalışır, her sonuç adlı bir değişken olur; sonraki adımlar
değişkenleri adıyla kullanır. Arayüzdeki kod görünümü ve akış görünümü aynı adım listesinden çizilir; palete yeni bir
işlem eklemek, OPS sözlüğüne bir kayıt eklemektir. İşlemler gerçek torch işlemleridir (dimag/posenc.py'deki RoPE dahil).

Adım biçimi: {"out": ["q"], "op": "linear", "args": ["x", "Wq"], "opts": {}}
  out : sonuç değişken adları (işlemin çıktı sayısı kadar)
  args: girdi değişken adları (işlemin girdi sayısı kadar)
  opts: değişken olmayan ayarlar (ör. split_heads için n_head)
"""

import inspect
import math
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

import torch

from .dembedding import DEmbedding
from .dhead import DHead
from .dimagdecoder import DimagDecoder
from .dimagmlp import DimagMLP
from .dlayernorm import DLayerNorm
from .dmultiheadcausalattention import DMultiHeadCausalAttention
from .dpositionalencoding import DPositionalEncoding
from .posenc import rope


def class_opts(cls: type) -> Dict[str, Any]:
    """Sınıfın kurucu imzasından satır ayarları (ad → varsayılan): kodda parametre eklenirse satırda kendiliğinden görünür.
    Varsayılanı olmayan parametre None olur (değer girdiden gelir, istenirse bağlanır); device satırda anlamsızdır, alınmaz."""
    return {n: (None if p.default is inspect.Parameter.empty else p.default)
            for n, p in inspect.signature(cls.__init__).parameters.items() if n not in ("self", "device")}


@dataclass
class Op:
    name: str
    label: str                       # palette görünen ad
    group: str                       # palet grubu
    args: List[str]                  # girdi adları (kodda görünen)
    n_out: int                       # kaç sonuç döner
    fn: Callable[..., Any]           # fn(*tensörler, **opts) -> tensör | tensör demeti
    doc: str = ""
    opts: Dict[str, Any] = field(default_factory=dict)   # ayar adı -> varsayılan


def _split_heads(t: torch.Tensor, n_head: int) -> torch.Tensor:
    """[T,C] -> [H,T,D] (C = H·D)."""
    T, C = t.shape[-2:]
    if C % n_head:
        raise ValueError(f"C ({C}) n_head'e ({n_head}) bölünmeli")
    return t.reshape(*t.shape[:-2], T, n_head, C // n_head).transpose(-3, -2)


def _merge_heads(t: torch.Tensor) -> torch.Tensor:
    """[H,T,D] -> [T,H·D]."""
    H, T, D = t.shape[-3:]
    return t.transpose(-3, -2).reshape(*t.shape[:-3], T, H * D)


def _scale(s: torch.Tensor, d: Optional[int] = None) -> torch.Tensor:
    """s ÷ √d; d verilmezse s'nin son boyutu (kare skor tablosunda token sayısı değil, kafa boyutu istenir: d ayarı)."""
    if d is None:
        raise ValueError("scale için d ayarı gerekli (kafa boyutu)")
    return s / math.sqrt(d)


def _causal_mask(s: torch.Tensor, context_length: int = 1024) -> torch.Tensor:
    T = s.shape[-1]
    if T > context_length:
        raise ValueError(f"dizi uzunluğu ({T}) context_length'i ({context_length}) aşıyor")
    future = torch.triu(torch.ones(T, T, dtype=torch.bool, device=s.device), diagonal=1)
    return s.masked_fill(future, float("-inf"))


def _rope(x: torch.Tensor, base: float = 10000.0) -> torch.Tensor:
    return rope(x, base)


def _pos_sin(x: torch.Tensor, context_length: int = 1024) -> torch.Tensor:
    """Gerçek DPositionalEncoding sınıfı: x'in konum sayısı kadar sin/cos satırı; dizi context_length'i aşarsa hata."""
    return DPositionalEncoding(x.shape[-1], context_length=int(context_length), device=x.device)(x)


def _layernorm(x: torch.Tensor, dim=None, eps: float = 1e-5) -> torch.Tensor:
    """Gerçek DLayerNorm sınıfı (gamma=1, beta=0 başlangıcı): x [..., C] → her satır normalize. dim boşsa x'in son boyutu."""
    if dim not in (None, "") and int(dim) != x.shape[-1]:
        raise ValueError(f"dim ({int(dim)}) x'in son boyutuyla ({x.shape[-1]}) aynı olmalı")
    return DLayerNorm(x.shape[-1], eps=float(eps), device=x.device)(x)


def _mlp(x: torch.Tensor, gate_proj: torch.Tensor, up_proj: torch.Tensor, down_proj: torch.Tensor, dropout: float = 0.0) -> torch.Tensor:
    """Gerçek DimagMLP sınıfı, verilen üç matrisle (x·W biçimi): x [T,C] → [T,C]. dropout > 0 ise sınıf eğitim kipinde (sabit tohumla) çalışır."""
    C = x.shape[-1]
    m = DimagMLP(C, hidden_mult=gate_proj.shape[1] // C, dropout=float(dropout), device=x.device).train(bool(dropout))
    with torch.no_grad():
        m.gate_proj.weight.copy_(gate_proj.T)
        m.up_proj.weight.copy_(up_proj.T)
        m.down_proj.weight.copy_(down_proj.T)
        with torch.random.fork_rng(devices=[x.device] if x.device.type == "cuda" else []):   # kartın rastgelesi global rastgeleyi kaydırmasın
            torch.manual_seed(0)
            return m(x)


def _decoder(x: torch.Tensor, Wq: torch.Tensor, Wk: torch.Tensor, Wv: torch.Tensor, Wo: torch.Tensor, gate_proj: torch.Tensor, up_proj: torch.Tensor,
             down_proj: torch.Tensor, causal: int = 1, dropout: float = 0.0, context_length: int = 1024, n_head: int = 1, rope: int = 0) -> torch.Tensor:
    """Gerçek DimagDecoder sınıfı, verilen yedi matrisle (x·W biçimi; LayerNorm'lar gamma=1, beta=0): x [T,C] → [T,C]."""
    C = x.shape[-1]
    m = DimagDecoder(C, n_head=int(n_head), hidden_mult=gate_proj.shape[1] // C, causal=bool(causal), dropout=float(dropout), context_length=int(context_length),
                     rope=bool(rope), device=x.device).train(bool(dropout))
    with torch.no_grad():
        D = m.attention.head_dim
        for h in range(m.attention.n_head):   # kafa h, matrislerin h. D'lik sütun dilimini kullanır
            for lin, w in ((m.attention.Wq[h], Wq), (m.attention.Wk[h], Wk), (m.attention.Wv[h], Wv)):
                lin.weight.copy_(w[:, h * D:(h + 1) * D].T)
        m.attention.Wo.weight.copy_(Wo.T)
        m.mlp.gate_proj.weight.copy_(gate_proj.T)
        m.mlp.up_proj.weight.copy_(up_proj.T)
        m.mlp.down_proj.weight.copy_(down_proj.T)
        with torch.random.fork_rng(devices=[x.device] if x.device.type == "cuda" else []):
            torch.manual_seed(0)
            return m(x)


def _head(x: torch.Tensor, lm_head: torch.Tensor) -> torch.Tensor:
    """Gerçek DHead sınıfı, verilen matrisle (x·W biçimi, W [C×vocab]): x [T,C] → logits [T,vocab]."""
    m = DHead(x.shape[-1], lm_head.shape[1], device=x.device)
    with torch.no_grad():
        m.lm_head.weight.copy_(lm_head.T)
    return m(x)


def _embedding(ids: torch.Tensor, E: torch.Tensor) -> torch.Tensor:
    """Gerçek DEmbedding sınıfı: ids [T] → E'nin satırları [T,C]."""
    return DEmbedding.from_array(E, device=E.device)(ids)


def _dropout(x: torch.Tensor, p: float = 0.0) -> torch.Tensor:
    """Eğitimdeki dropout: her değeri p olasılıkla sıfırlar, kalanı 1/(1-p) ile büyütür. Kartta sonuç hep aynı kalsın diye sabit tohumla
    gösterilir; p=0 hiçbir şey yapmaz (çıkarımda, model.eval() iken de dropout hiçbir şey yapmaz)."""
    if not 0.0 <= p < 1.0:
        raise ValueError(f"p [0, 1) aralığında olmalı (verilen {p})")
    if p == 0.0:
        return x
    keep = (torch.rand(x.shape, generator=torch.Generator().manual_seed(0)) >= p).to(x.device)
    return x * keep / (1.0 - p)


def _causal_attention(x: torch.Tensor, Wq: torch.Tensor, Wk: torch.Tensor, Wv: torch.Tensor, Wo: torch.Tensor,
                      causal: int = 1, dropout: float = 0.0, context_length: int = 1024, n_head: int = 1, rope: int = 0) -> torch.Tensor:
    """Gerçek DMultiHeadCausalAttention sınıfı, verilen dört matrisle (x·W biçimi): x [T,C] → [T,C]. dropout > 0 ise sınıf eğitim kipinde (sabit tohumla) çalışır."""
    a = DMultiHeadCausalAttention(x.shape[-1], n_head=int(n_head), causal=bool(causal), dropout=float(dropout), context_length=int(context_length), rope=bool(rope), device=x.device).train(bool(dropout))
    with torch.no_grad():
        D = a.head_dim
        for h in range(a.n_head):   # kafa h, matrislerin h. D'lik sütun dilimini kullanır (x·W biçimi)
            for lin, w in ((a.Wq[h], Wq), (a.Wk[h], Wk), (a.Wv[h], Wv)):
                lin.weight.copy_(w[:, h * D:(h + 1) * D].T)
        a.Wo.weight.copy_(Wo.T)
        with torch.random.fork_rng(devices=[x.device] if x.device.type == "cuda" else []):   # kartın rastgelesi global rastgeleyi kaydırmasın
            torch.manual_seed(0)
            return a(x)


OPS: Dict[str, Op] = {o.name: o for o in [
    Op("matmul", "matmul A × B", "MATRİS", ["A", "B"], 1, lambda a, b: a @ b, "matris çarpımı (son iki boyut)"),
    Op("transpose", "transpose Aᵀ", "MATRİS", ["A"], 1, lambda a: a.transpose(-2, -1), "son iki boyutu değiştirir"),
    Op("add", "topla A + B", "MATRİS", ["A", "B"], 1, lambda a, b: a + b),
    Op("scale", "ölçekle A ÷ √d", "MATRİS", ["A"], 1, _scale, "√d'ye böler (d: kafa boyutu)", {"d": None}),
    Op("multiply", "çarp A ⊙ B", "MATRİS", ["A", "B"], 1, lambda a, b: a * b, "eleman eleman çarpım (aynı şekilde iki matris)"),
    Op("linear", "linear x·W", "DÖNÜŞÜM", ["x", "W"], 1, lambda x, w: x @ w, "x·W (bias yok)"),
    Op("split_heads", "kafalara ayır", "DÖNÜŞÜM", ["x"], 1, _split_heads, "[T,C] → [H,T,D]", {"n_head": 1}),
    Op("merge_heads", "kafaları birleştir", "DÖNÜŞÜM", ["x"], 1, _merge_heads, "[H,T,D] → [T,C]"),
    Op("concat", "yan yana ekle (cat)", "DÖNÜŞÜM", ["A", "B"], 1, lambda a, b: torch.cat([a, b], dim=-1), "son boyutta yan yana ekler: [T,D] + [T,D] → [T,2D]"),
    Op("softmax", "softmax", "AKTİVASYON / MASKE", ["x"], 1, lambda x: torch.softmax(x, dim=-1), "satır toplamı 1"),
    Op("causal_mask", "causal maske", "AKTİVASYON / MASKE", ["s"], 1, _causal_mask, "gelecek konumlar −∞; dizi context_length'i aşarsa hata", {"context_length": 1024}),
    Op("gelu", "gelu", "AKTİVASYON / MASKE", ["x"], 1, lambda x: torch.nn.functional.gelu(x)),
    Op("rope", "RoPE", "POZİSYON / NORM", ["x"], 1, _rope, "matrisin her satırını (token vektörünü) konumuna göre döndürür; dikkatte q ve k için ayrı ayrı kullanılır", {"base": 10000.0}),
    Op("pos_sin", "pozisyon matrisi (sin/cos)", "POZİSYON / NORM", ["x"], 1, _pos_sin, "x ile aynı boyda sabit pozisyon matrisi; add ile x'e eklenir; dizi context_length'i aşarsa hata", {"context_length": 1024}),
    Op("layernorm", "LayerNorm (DLayerNorm)", "POZİSYON / NORM", ["x"], 1, _layernorm, "her satırı ortalama 0, varyans 1 yapar (gamma=1, beta=0)", class_opts(DLayerNorm)),
    Op("dropout", "dropout", "AKTİVASYON / MASKE", ["x"], 1, _dropout, "eğitimde değerleri p olasılıkla sıfırlar (kartta sabit tohumla gösterilir)", {"p": 0.0}),
    Op("embedding", "embedding (DEmbedding)", "KATMAN", ["ids", "E"], 1, _embedding, "token id'lerinin E matrisindeki satırları"),
    Op("mlp", "MLP (DimagMLP)", "KATMAN", ["x", "gate_proj", "up_proj", "down_proj"], 1, _mlp,
       "gate_proj → gelu, up_proj, çarpım, down_proj (kapılı MLP)", {"dropout": 0.0}),
    Op("head", "çıkış başı (DHead)", "KATMAN", ["x", "lm_head"], 1, _head, "her token vektörünü sözlükteki her token için bir puana (logit) çevirir: [T,C] → [T,vocab]"),
    Op("decoder", "Decoder bloğu (DimagDecoder)", "KATMAN", ["x", "Wq", "Wk", "Wv", "Wo", "gate_proj", "up_proj", "down_proj"], 1, _decoder,
       "layernorm → dikkat → toplama, layernorm → MLP → toplama (tek transformer katmanı)", {"causal": 1, "dropout": 0.0, "context_length": 1024, "n_head": 1, "rope": 0}),
    Op("causal_attention", "nedensel dikkat (DMultiHeadCausalAttention)", "KATMAN", ["x", "Wq", "Wk", "Wv", "Wo"], 1, _causal_attention,
       "q,k,v → skor → maske → softmax → dropout → w·v → Wo → dropout (çok kafa); causal: 1 açık / 0 kapalı", {"causal": 1, "dropout": 0.0, "context_length": 1024, "n_head": 1, "rope": 0}),
]}


class ProgramError(ValueError):
    """Hangi adımda ne olduğunu söyler (adım numarası 1'den)."""

    def __init__(self, step: int, msg: str):
        super().__init__(f"adım {step}: {msg}")
        self.step = step


def validate(steps: List[dict], known: List[str]) -> None:
    """Çalıştırmadan önce: işlem var mı, argüman/çıktı sayısı tutuyor mu, kullanılan değişken tanımlı mı."""
    have = set(known)
    for i, st in enumerate(steps, 1):
        op = OPS.get(st.get("op"))
        if op is None:
            raise ProgramError(i, f"bilinmeyen işlem: {st.get('op')!r}")
        if len(st.get("args", [])) != len(op.args):
            raise ProgramError(i, f"{op.name} {len(op.args)} girdi bekler ({', '.join(op.args)})")
        if len(st.get("out", [])) != op.n_out:
            raise ProgramError(i, f"{op.name} {op.n_out} sonuç döner")
        for a in st["args"]:
            if a not in have:
                raise ProgramError(i, f"'{a}' tanımlı değil")
        have.update(st["out"])


def run(steps: List[dict], env: Dict[str, torch.Tensor], device: Optional[str] = None) -> List[Dict[str, torch.Tensor]]:
    """Adımları sırayla çalıştırır. Dönüş: her adım için {değişken: o adımın sonucu} (aynı ad yeniden atanabilir: s = mask(s)).
    device verilirse girdiler (x, ağırlıklar) önce o aygıta taşınır; işlemler girdinin aygıtında çalışır."""
    validate(steps, list(env))
    env = {k: (v.to(device) if device else v) for k, v in env.items()}
    results: List[Dict[str, torch.Tensor]] = []
    for i, st in enumerate(steps, 1):
        op = OPS[st["op"]]
        opts = {**{k: v for k, v in op.opts.items() if v is not None}, **st.get("opts", {})}
        try:
            out = op.fn(*[env[a] for a in st["args"]], **opts)
        except Exception as ex:   # torch şekil hataları vb.: hangi adımda olduğu belli olsun
            raise ProgramError(i, f"{op.name}: {ex}") from ex
        out = out if isinstance(out, tuple) else (out,)
        step_res = dict(zip(st["out"], out))
        env.update(step_res)
        results.append(step_res)
    return results


def attention_program(n_head: int = 1, head_dim: int = 4, rope: bool = False, causal: bool = True, dropout: float = 0.0, context_length: int = 1024) -> List[dict]:
    """Hazır Attention forward'ı (DimagSelfAttention ile aynı hesap; n_head > 1 için çok kafa adımları); palette düzenlenebilir başlangıç noktası."""
    s = lambda out, op, args, **opts: {"out": out, "op": op, "args": args, "opts": opts}
    steps = [s(["q"], "linear", ["x", "Wq"]), s(["k"], "linear", ["x", "Wk"]), s(["v"], "linear", ["x", "Wv"])]
    if n_head > 1:   # tek kafada (sınıfın hali) kafa bölme/birleştirme adımı yok
        steps += [s(["q"], "split_heads", ["q"], n_head=n_head), s(["k"], "split_heads", ["k"], n_head=n_head), s(["v"], "split_heads", ["v"], n_head=n_head)]
    if rope:
        steps += [s(["q"], "rope", ["q"]), s(["k"], "rope", ["k"])]
    steps += [s(["kT"], "transpose", ["k"]), s(["s"], "matmul", ["q", "kT"]), s(["s"], "scale", ["s"], d=head_dim)]
    if causal:
        steps.append(s(["s"], "causal_mask", ["s"], context_length=context_length))
    steps += [s(["w"], "softmax", ["s"]), s(["w"], "dropout", ["w"], p=dropout), s(["o"], "matmul", ["w", "v"])]
    if n_head > 1:
        steps.append(s(["o"], "merge_heads", ["o"]))
    steps.append(s(["y"], "linear", ["o", "Wo"]))
    return steps


def multihead_program(n_head: int = 1, head_dim: int = 4, causal: bool = True, dropout: float = 0.0, context_length: int = 1024, rope: bool = False) -> List[dict]:
    """DMultiHeadCausalAttention.forward'ı (dimag/dmultiheadcausalattention.py): for döngüsünün her turu açık yazılır (değişken adlarına kafa
    numarası eklenir: q0, k0, … q1, k1, …), sonra kafalar yan yana eklenir ve Wo uygulanır."""
    s = lambda out, op, args, **opts: {"out": out, "op": op, "args": args, "opts": opts}
    steps: List[dict] = []
    for h in range(n_head):
        q, k, v, kT, sc, w, o = (f"{n}{h}" for n in ("q", "k", "v", "kT", "s", "w", "o"))
        steps += [s([q], "linear", ["x", f"Wq{h}"]), s([k], "linear", ["x", f"Wk{h}"]), s([v], "linear", ["x", f"Wv{h}"]),
                  s([kT], "transpose", [k]), s([sc], "matmul", [q, kT]), s([sc], "scale", [sc], d=head_dim)]
        if rope:   # linear satırlarından sonra, kT'den önce (sınıftaki sıra): q = rope(q); k = rope(k)
            steps[len(steps) - 3:len(steps) - 3] = [s([q], "rope", [q]), s([k], "rope", [k])]
        if causal:
            steps.append(s([sc], "causal_mask", [sc], context_length=context_length))
        steps += [s([w], "softmax", [sc]), s([w], "dropout", [w], p=dropout), s([o], "matmul", [w, v])]
    cat = "o0"
    for h in range(1, n_head):   # o = torch.cat(outs, dim=-1): kafa çıktıları sırayla yan yana eklenir
        steps.append(s(["o"], "concat", [cat, f"o{h}"]))
        cat = "o"
    steps.append(s(["y"], "linear", [cat, "Wo"]))
    return steps


def mlp_program() -> List[dict]:
    """DimagMLP.forward'ı (dimag/dimagmlp.py): gate_proj → gelu, up_proj, ikisi eleman eleman çarpılır, down_proj ile geri daraltılır; satır satır aynı."""
    s = lambda out, op, args, **opts: {"out": out, "op": op, "args": args, "opts": opts}
    return [s(["gate"], "linear", ["x", "gate_proj"]), s(["gate"], "gelu", ["gate"]), s(["up"], "linear", ["x", "up_proj"]),
            s(["h"], "multiply", ["gate", "up"]), s(["y"], "linear", ["h", "down_proj"])]


def decoder_program(n_head: int = 1, causal: bool = True, dropout: float = 0.0, context_length: int = 1024, rope: bool = False) -> List[dict]:
    """DimagDecoder.forward'ı (dimag/dimagdecoder.py): norm1(x) artığı, dikkat, norm1, toplama; norm2 artığı, MLP, norm2, toplama; satır satır aynı.
    İki norm da iki kez kullanılır (aynı sınıf nesnesi): norm1 eps=1e-6, norm2 eps=1e-5."""
    s = lambda out, op, args, **opts: {"out": out, "op": op, "args": args, "opts": opts}
    return [s(["res"], "layernorm", ["x"], eps=1e-06),
            s(["x"], "causal_attention", ["x", "Wq", "Wk", "Wv", "Wo"], causal=int(causal), dropout=dropout, context_length=context_length, n_head=n_head, rope=int(rope)),
            s(["x"], "layernorm", ["x"], eps=1e-06),
            s(["x"], "add", ["res", "x"]),
            s(["res"], "layernorm", ["x"], eps=1e-05),
            s(["x"], "mlp", ["x", "gate_proj", "up_proj", "down_proj"], dropout=dropout),
            s(["x"], "layernorm", ["x"], eps=1e-05),
            s(["y"], "add", ["res", "x"])]


def head_program() -> List[dict]:
    """DHead.forward'ı (dimag/dhead.py): tek satır, logits = lm_head(x)."""
    return [{"out": ["logits"], "op": "head", "args": ["x", "lm_head"], "opts": {}}]


def model_program(causal: bool = True, dropout: float = 0.0, context_length: int = 1024, n_head: int = 1, rope: bool = True) -> List[dict]:
    """DimagModel.forward'ı (dimag/dimagmodel.py): embedding, nedensel dikkat, çıkış başı (logits); satır satır aynı. Pozisyon bilgisi RoPE ile dikkatin içinde q,k'ya girer."""
    s = lambda out, op, args, **opts: {"out": out, "op": op, "args": args, "opts": opts}
    return [s(["x"], "embedding", ["ids", "E"]),
            s(["y"], "causal_attention", ["x", "Wq", "Wk", "Wv", "Wo"], causal=int(causal), dropout=dropout, context_length=context_length, n_head=n_head, rope=int(rope)),
            s(["logits"], "head", ["y", "lm_head"])]
