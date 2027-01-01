"""
Kodsuz kodlama çalıştırıcısı: grafikten üretilen Python programını çalıştırır ve değerleri toplar (sözleşme: docs/KODSUZ_SOZLESME.md).

Ayrı süreçte çalışır (`python -m server.kodsuz_runner`, stdin'den JSON alır, stdout'a JSON yazar): kullanıcı kodu sonsuz döngüye girerse
ya da torch yüklerse sunucu etkilenmez; sunucu zaman aşımında süreci öldürür.

Oturum (`--kernel`): süreç yaşar, her satırda bir istek alır; nesneler istekler arasında bellekte kalır (bkz. Session). Böylece bir kartın
▶'ı yalnız o adımı canlı nesneler üstünde çalıştırır (önce `train`, sonra `token_stats` gibi).

Program = üretilen kod (tanımlar + birimler). Çalıştırma yalnız sarmalar ekler:
  - tanımlardaki fonksiyon gövdeleri AST ile işaretlenir: her satırın değeri (atama/return/ifade/koşul/döngü sayısı) kaydedilir;
  - her birim (sınıf örneği, fonksiyon çağrısı…) try/except ile sarılır: hata olunca değişken None olur, hata kaydedilir, akış sürer
    (arayüzdeki "başarısız çalışma → None" davranışı).
"""

import ast
import contextlib
import copy
import functools
import importlib
import inspect
import io
import json
import os
import re
import sys
import time
import traceback
from typing import Any, Dict, List, Optional, Tuple

from .kodsuz_graph import ROOT, Gen, Graph, Unit, generate, idf, lit, registry

MAX_LIST = 200
MAX_STR = 20000
TENSOR_PREVIEW = 64


# ---------------------------------------------------------------------------------------------------------------- değer kodlaması

def _is_tensorlike(v: Any) -> bool:
    mod = type(v).__module__ or ""
    return (mod.startswith("torch") or mod.startswith("numpy")) and hasattr(v, "shape") and hasattr(v, "dtype")


def enc(v: Any, depth: int = 0) -> Any:
    """Python değeri -> sözleşmedeki V (JSON)."""
    if v is None or isinstance(v, bool):
        return v
    if isinstance(v, int):
        return v
    if isinstance(v, float):
        return v if (v == v and abs(v) != float("inf") and v != int(v)) else {"$f": repr(v)}
    if isinstance(v, str):
        return v if len(v) <= MAX_STR else {"$r": repr(v[:200]) + "…"}
    if _is_tensorlike(v):
        try:
            flat = v.detach().cpu().reshape(-1)[:TENSOR_PREVIEW].tolist() if hasattr(v, "detach") else v.reshape(-1)[:TENSOR_PREVIEW].tolist()
            return {"$x": "tensor", "shape": [int(x) for x in v.shape], "dtype": str(v.dtype).replace("torch.", ""), "v": [x if (not isinstance(x, float) or (x == x and abs(x) != float("inf"))) else {"$f": repr(x)} for x in flat]}
        except Exception:
            return {"$r": f"tensor{list(v.shape)}"}
    if depth > 6:
        return {"$r": repr(v)[:200]}
    if isinstance(v, list):
        if len(v) > MAX_LIST:
            return {"$l": [enc(x, depth + 1) for x in v[:MAX_LIST]], "$n": len(v)}
        return [enc(x, depth + 1) for x in v]
    if isinstance(v, tuple):
        return {"$t": [enc(x, depth + 1) for x in v[:MAX_LIST]]}
    if isinstance(v, dict):
        return {"$d": [[enc(k, depth + 1), enc(x, depth + 1)] for k, x in list(v.items())[:MAX_LIST]]}
    cls = type(v)
    if cls.__module__ == "__kodsuz__" and hasattr(v, "__dict__"):
        return {"$o": cls.__name__, "a": {k: enc(x, depth + 1) for k, x in vars(v).items() if not k.startswith("_")}}
    r = repr(v)
    return {"$r": r[:2000]}


# ---------------------------------------------------------------------------------------------------------------- çalışma durumu

class State:
    def __init__(self, gen: Gen, g: Graph):
        self.gen = gen
        self.g = g
        self.values: Dict[str, Any] = {}
        self.fns: Dict[int, dict] = {}
        self.objs: Dict[int, Any] = {}
        self.errs: List[dict] = []
        self.merr: Dict[str, str] = {}
        self.cur: Optional[dict] = None
        self.stdout = io.StringIO()

    def fn_rec(self, fid: int) -> dict:
        return self.fns.setdefault(fid, {"err": None, "args": [], "ret": None, "lines": {}})

    # -- kullanıcı koduna enjekte edilen yardımcılar (adlar __ ile başlar)
    def begin(self, fid: Optional[int]):
        self.cur = {"fid": fid, "busy": False} if fid is not None else None

    def end(self):
        self.cur = None

    def enter(self, fid: int, pids: List[int], vals: List[Any]):
        c = self.cur
        if c and c["fid"] == fid and not c["busy"]:
            c["busy"] = True
            rec = self.fn_rec(fid)
            rec["args"] = [enc(a) for a in vals]
            for pid, a in zip(pids, vals):
                self.values[f"{fid}|a:{pid}"] = enc(a)
            return rec
        return None

    def rec_line(self, r: Optional[dict], fid: int, lid: int, kind: str, name: Optional[str], val: Any):
        if r is None:
            return val
        if kind == "a":
            r["lines"][lid] = {"k": "a", "name": name, "val": enc(val)}
            if name is not None:
                self.values[f"{fid}|b:{lid}:out"] = enc(val)
        elif kind == "r":
            r["lines"][lid] = {"k": "r", "val": enc(val)}
        elif kind == "x":
            if val is not None:
                r["lines"][lid] = {"k": "x", "val": enc(val)}
        return val

    def cond(self, r: Optional[dict], lid: int, val: Any):
        if r is not None:
            r["lines"][lid] = {"k": "c", "val": bool(val)}
        return val

    def whl(self, r: Optional[dict], lid: int, val: Any):
        if r is not None and val:
            e = r["lines"].setdefault(lid, {"k": "l", "n": 0})
            e["n"] += 1
        return val

    def iter_(self, r: Optional[dict], lid: int, it: Any):
        if r is None:
            yield from it
            return
        e = r["lines"][lid] = {"k": "l", "n": 0}
        for x in it:
            e["n"] += 1
            yield x

    def port(self, r: Optional[dict], fid: int, lid: int, port: str, val: Any):
        if r is not None:
            self.values[f"{fid}|b:{lid}:{port}"] = enc(val)

    def val(self, key: str, fn):
        try:
            self.values[key] = enc(fn())
        except Exception:
            pass

    def obj(self, nid: int, v: Any):
        self.objs[nid] = enc(v)

    def uerr(self, unit: Unit, e: BaseException):
        gen = self.gen
        tb = e.__traceback__
        frames = traceback.extract_tb(tb)
        fid, lid, idx = None, None, 0
        for fr in frames:
            if fr.filename == "<kodsuz>" and fr.lineno in gen.smap:
                fid, lid = gen.smap[fr.lineno]
                break
        msg = f"{type(e).__name__}: {e}"
        if fid is not None:
            idx, src = gen.line_src.get((fid, lid), (0, ""))
            fn = self.g.by_id.get(fid, {})
            if unit.begin == fid or unit.kind == "fn" or isinstance(e, SyntaxError):   # sözdizimi hatası her durumda satıra işlenir
                rec = self.fn_rec(fid)
                if rec["err"] is None:
                    rec["err"] = {"line": idx, "msg": msg}
                rec["lines"][lid] = {"k": "e", "msg": msg}
            owner = self.g.by_id.get(fn.get("parent"), {}).get("name", "") if fn.get("init") else ""
            name = (owner + "." if owner else "") + fn.get("name", "?")
            self.errs.append({"node": fid, "title": f"{name} · satır {idx}", "msg": f"{name} · satır {idx}: {msg}" + (f"\n> {src}" if src else "")})
        else:   # birim ifadesinin kendisi (kurucu imzası, otomatik satırlar…) başarısız
            if unit.kind == "imeth":
                self.merr[f"{unit.node}|m{unit.k.split('_')[1]}"] = msg
            nm = unit.title or str(unit.node)
            self.errs.append({"node": unit.node, "title": nm, "msg": f"{nm}: {msg}"})
            if unit.kind in ("cls", "inst") and unit.begin is not None:
                self.fn_rec(unit.begin)["err"] = {"line": 0, "msg": msg}


# ---------------------------------------------------------------------------------------------------------------- AST işaretleme

def _name(n: str) -> ast.Name:
    return ast.Name(id=n, ctx=ast.Load())


def _const(v: Any) -> ast.Constant:
    return ast.Constant(value=v)


def _call(fn: str, *args: ast.AST) -> ast.Call:
    return ast.Call(func=_name(fn), args=list(args), keywords=[])


def _to_load(node: ast.AST) -> ast.AST:
    n = copy.deepcopy(node)
    for x in ast.walk(n):
        if hasattr(x, "ctx"):
            x.ctx = ast.Load()
    return n


def _strip_returns(stmts: List[ast.stmt]) -> List[ast.stmt]:
    """Satır modunda hedeften önceki return'ler işlevsizleşir (değeri hesaplanır ama fonksiyon bitmez)."""
    out: List[ast.stmt] = []
    for s in stmts:
        if isinstance(s, ast.Return):
            out.append(ast.copy_location(ast.Expr(value=s.value or _const(None)), s))
            continue
        for fld in ("body", "orelse", "finalbody"):
            if hasattr(s, fld) and isinstance(getattr(s, fld), list) and not isinstance(s, (ast.FunctionDef, ast.ClassDef)):
                setattr(s, fld, _strip_returns(getattr(s, fld)))
        if isinstance(s, ast.Try):
            for h in s.handlers:
                h.body = _strip_returns(h.body)
        out.append(s)
    return out


class Instrumenter:
    def __init__(self, gen: Gen, line_target: Optional[Tuple[int, int]] = None):
        self.gen = gen
        self.target = line_target   # (fn kimliği, satır kimliği)

    def run(self, tree: ast.Module) -> ast.Module:
        for node in list(ast.walk(tree)):
            if isinstance(node, ast.FunctionDef) and node.lineno in self.gen.fdefs:
                self.fn(node, self.gen.fdefs[node.lineno])
        return tree

    # -- bir fonksiyon
    def fn(self, node: ast.FunctionDef, fid: int):
        gen = self.gen
        first = next((i for i, s in enumerate(node.body) if s.lineno in gen.smap), None)
        if first is None:
            return
        pre, body = node.body[:first], node.body[first:]
        fnode = next((n for n in gen.units_graph.nodes if n["id"] == fid), None)
        params = [p for p in (fnode or {}).get("params", [])]
        pids = ast.List(elts=[_const(p["id"]) for p in params], ctx=ast.Load())
        pvals = ast.List(elts=[_name(idf(p["name"])) for p in params], ctx=ast.Load())
        prologue = ast.Assign(targets=[ast.Name(id="_kz_r", ctx=ast.Store())], value=_call("_kz_enter", _const(fid), pids, pvals), lineno=node.lineno)
        if self.target and self.target[0] == fid:
            body = self.tolerant(body)
        body = self.stmts(body, fid)
        try_node = ast.Try(body=body, handlers=[], orelse=[], finalbody=[ast.Pass()], lineno=body[0].lineno if body else node.lineno)
        node.body = pre + [prologue, try_node]
        ast.fix_missing_locations(node)

    def tolerant(self, body: List[ast.stmt]) -> List[ast.stmt]:
        """Satır modu: hedefi içeren üst düzey ifadeye kadar olanlar hata/return yok sayılarak çalışır; sonrası atılır."""
        _, lid = self.target
        tl = next((ln for ln, (f, l) in self.gen.smap.items() if l == lid and f == self.target[0]), None)
        if tl is None:
            return body
        out: List[ast.stmt] = []
        for s in body:
            end = getattr(s, "end_lineno", s.lineno)
            if s.lineno <= tl <= end:
                out.append(s)
                break
            s2 = _strip_returns([s])[0]
            tr = ast.Try(body=[s2], handlers=[ast.ExceptHandler(type=_name("BaseException"), name=None, body=[ast.Pass()])], orelse=[], finalbody=[], lineno=s.lineno)
            out.append(tr)
        return out

    # -- ifade listesi
    def stmts(self, stmts: List[ast.stmt], fid: int) -> List[ast.stmt]:
        out: List[ast.stmt] = []
        for s in stmts:
            out.extend(self.stmt(s, fid))
        return out or [ast.Pass()]

    def ports(self, lid: int, fid: int, kind: str) -> List[ast.stmt]:
        meta = self.gen.bmeta.get(lid)
        if not meta:
            return []
        out = []
        for port, expr in meta[kind].items():
            try:
                e = ast.parse(expr, mode="eval").body
            except SyntaxError:
                continue
            out.append(ast.Expr(value=_call("_kz_P", _name("_kz_r"), _const(fid), _const(lid), _const(port), e)))
        return out

    def stmt(self, s: ast.stmt, fid: int) -> List[ast.stmt]:
        gen = self.gen
        sm = gen.smap.get(getattr(s, "lineno", -1))
        lid = sm[1] if sm and sm[0] == fid else None
        # iç içe bloklar önce
        for fld in ("body", "orelse", "finalbody"):
            if isinstance(s, (ast.If, ast.For, ast.While, ast.Try, ast.With)) and isinstance(getattr(s, fld, None), list):
                setattr(s, fld, self.stmts(getattr(s, fld), fid))
        if isinstance(s, ast.Try):
            for h in s.handlers:
                h.body = self.stmts(h.body, fid)
        if lid is None:
            return [s]
        loc = lambda n: ast.copy_location(n, s)
        if isinstance(s, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            if isinstance(s, ast.AnnAssign) and s.value is None:
                return [s]
            target = s.targets[0] if isinstance(s, ast.Assign) else s.target
            if lid in gen.bmeta:   # blok satırı: port değerleri kaydedilir
                return [loc(x) for x in self.ports(lid, fid, "in")] + [s] + [loc(x) for x in self.ports(lid, fid, "out")]
            name = ast.unparse(target) if isinstance(target, (ast.Name, ast.Attribute)) else None
            rec = ast.Expr(value=_call("_kz_R", _name("_kz_r"), _const(fid), _const(lid), _const("a"), _const(name), _to_load(target)))
            return [s, loc(rec)]
        if isinstance(s, ast.Expr):
            return [loc(ast.Expr(value=_call("_kz_R", _name("_kz_r"), _const(fid), _const(lid), _const("x"), _const(None), s.value)))]
        if isinstance(s, ast.Return):
            return [loc(ast.Return(value=_call("_kz_R", _name("_kz_r"), _const(fid), _const(lid), _const("r"), _const(None), s.value or _const(None))))]
        if isinstance(s, ast.If):
            s.test = _call("_kz_C", _name("_kz_r"), _const(lid), s.test)
            return [s]
        if isinstance(s, ast.While):
            s.test = _call("_kz_W", _name("_kz_r"), _const(lid), s.test)
            return [s]
        if isinstance(s, ast.For):
            s.iter = _call("_kz_ITER", _name("_kz_r"), _const(lid), s.iter)
            return [s]
        return [s]


# ---------------------------------------------------------------------------------------------------------------- program kurma ve çalıştırma

def _unit_text(u: Unit, reuse: bool = False) -> List[str]:
    """Birimin çalıştırılan hali (gösterilenden fazlası: hata yakalama + kayıt). `reuse`: oturumdaki canlı nesne kullanılır, deyim çalışmaz;
    yalnız değerleri yeniden kaydedilir."""
    begin = "None" if u.begin is None else str(u.begin)
    uid = f"_kz_U[{u.k!r}]"
    out = [] if reuse else [f"_kz_begin({begin})", "try:", f"    {u.stmt}", "except BaseException as _kz_e:", f"    _kz_uerr({uid}, _kz_e)", f"    {u.var} = None", "finally:", "    _kz_end()"]
    for key, expr in u.recs:
        out.append(f"_kz_val({key!r}, lambda: {expr})")
    if u.objkey is not None:
        out.append(f"_kz_obj({u.objkey}, {u.var})")
    return out


def _trace_src(g: Graph, st: State) -> None:
    """Tanımı dosyada duran sınıfların (src) metotlarını sarar: her çağrının bağımsız değişkenleri ve dönüşü o metodun kartına kaydedilir
    (son çağrı kalır). Böylece içe aktarılan sınıfta da parametre ve dönüş değerleri arayüzde görünür. property / classmethod / staticmethod sarılmaz."""
    for c in g.nodes:
        if c.get("t") != "cls" or not c.get("src"):
            continue
        cls = getattr(importlib.import_module(c["src"]["module"]), c["src"]["name"], None)
        for f in g.kids(c) if cls is not None else []:
            name = "__init__" if f.get("init") else idf(f["name"])
            raw = cls.__dict__.get(name)
            raw = getattr(raw, "_kz_raw", raw)   # oturumda sınıf bellekte kalır: önceki çalıştırmanın sarmalı üst üste binmesin
            if not inspect.isfunction(raw):
                continue
            params = c["inputs"] if f.get("init") else f.get("params") or []

            def wrap(fn=raw, fid=f["id"], params=params):
                sig = inspect.signature(fn)

                @functools.wraps(fn)
                def w(*a, **k):
                    rec = st.fn_rec(fid)
                    try:
                        b = sig.bind(*a, **k)
                        b.apply_defaults()
                        vals = [b.arguments.get(idf(p["name"])) for p in params]
                        rec["args"] = [enc(v) for v in vals]
                        for p, v in zip(params, vals):
                            st.values[f"{fid}|a:{p['id']}"] = enc(v)
                    except TypeError:
                        pass   # yanlış çağrı: asıl hatayı fonksiyonun kendisi versin
                    try:
                        out = fn(*a, **k)
                    except BaseException as e:
                        rec["err"] = {"line": 0, "msg": f"{type(e).__name__}: {e}"}
                        raise
                    rec["err"] = None
                    rec["ret"] = enc(out)
                    return out
                w._kz_raw = fn
                return w
            setattr(cls, name, wrap())


def _compile(gen: Gen, line_target: Optional[Tuple[int, int]], g: Graph, plan: Optional[Dict[str, str]] = None) -> Any:
    """Tanımları derler; sözdizimi hatası olan fonksiyonun gövdesi, hatayı çağrıldığında fırlatan tek ifadeyle değişir (diğerleri çalışır).
    `plan` (oturum): yalnız plandaki birimler; 'run' çalışır, 'reuse' canlı nesnesiyle kalır (bkz. _plan)."""
    gen.units_graph = g   # Instrumenter için
    lines = (gen.header + gen.defs)
    for _ in range(20):
        src = "\n".join(lines) + "\n"
        try:
            tree = ast.parse(src)
            break
        except SyntaxError as e:
            ln = e.lineno or 0
            fid = next((fid for fid, (a, b) in gen.fn_range.items() if a <= ln <= b), None)
            if fid is None:
                raise
            a, b = gen.fn_range[fid]
            lid = gen.smap.get(ln, (fid, 0))[1]
            # gövdeyi, aynı satır sayısını koruyarak, hata fırlatan tek ifadeyle değiştir
            indent = re.match(r"\s*", lines[a - 1]).group(0) if a - 1 < len(lines) else "    "
            lines[a - 1] = indent + f"raise SyntaxError({e.msg!r})"
            for k in range(a, b):
                lines[k] = ""
            for k in range(a, b + 1):
                gen.smap.pop(k, None)
            gen.smap[a] = (fid, lid)
    else:
        raise SyntaxError("üretilen kod derlenemedi")
    tree = Instrumenter(gen, line_target).run(tree)
    ast.fix_missing_locations(tree)
    # birimler: tanımlardan sonra (satır numaraları tanım bölgesinin ötesinde kalır)
    unit_src = []
    for u in gen.ordered:
        if plan is None:
            unit_src.extend(_unit_text(u))
        elif u.k in plan:
            unit_src.extend(_unit_text(u, plan[u.k] == "reuse"))
    if plan is not None:   # nesnelerin değerleri sonda bir kez daha: bu çalıştırmadaki metot çağrıları nesneyi değiştirmiş olabilir
        for u in gen.ordered:
            if u.k in plan and u.kind in ("cls", "inst"):
                unit_src.extend(_unit_text(u, True))
    full = ast.parse("\n".join(unit_src) + "\n") if unit_src else ast.parse("")
    pad = len(lines)
    for n in ast.walk(full):
        if hasattr(n, "lineno"):
            n.lineno += pad
        if hasattr(n, "end_lineno") and n.end_lineno is not None:
            n.end_lineno += pad
    tree.body.extend(full.body)
    return compile(tree, "<kodsuz>", "exec")



class Session:
    """Kalıcı oturum (Jupyter çekirdeği gibi): nesneler istekler arasında yaşar.
      ns    : programın ad alanı (nesneler burada durur)
      sigs  : birim -> son çalıştığı andaki imzası (deyim + bağlı girdi değerleri + bağımlılıklarının sürümü)
      ver   : birim -> kaç kez çalıştı (bağımlısının imzasına girer: nesne yeniden kurulunca ona bağlı nesneler de yenilenir)
      defs  : tuvalde tanımlı sınıf/fonksiyonların özeti;  mtimes: içe aktarılan proje dosyalarının değişme zamanı
    Tanımlar ya da bir proje dosyası değişirse eski nesneler eski kodla kalırdı: çalıştırıcı `restart` yanıtı verir, sunucu süreci yeniden başlatır."""

    def __init__(self) -> None:
        self.ns: Dict[str, Any] = {}
        self.sigs: Dict[str, Any] = {}
        self.ver: Dict[str, int] = {}
        self.defs: Optional[str] = None
        self.mtimes: Dict[str, float] = {}


def _defs_sig(g: Graph) -> str:
    """Tuvalde tanımlı (dosyada durmayan) sınıf ve fonksiyonların içeriği; konum/boyut gibi görsel alanlar girmez."""
    src = {c["id"] for c in g.nodes if c.get("t") == "cls" and c.get("src")}
    rows = []
    for n in g.nodes:
        if n.get("t") not in ("cls", "fn") or n["id"] in src or n.get("parent") in src:
            continue
        rows.append([[n.get(k) for k in ("id", "t", "name", "type", "init", "parent", "first", "deco", "rann")],
                     [[(p.get("name"), p.get("type"), p.get("def"), p.get("ann"), p.get("rdef")) for p in n.get(k) or []] for k in ("params", "inputs", "props")],
                     [(l.get("text"), l.get("ind"), l.get("k"), l.get("ref"), l.get("v")) for l in n.get("lines") or []]])
    return json.dumps(rows, sort_keys=True, default=str)


def _mod_times(root: str) -> Dict[str, float]:
    """İçe aktarılmış proje dosyaları (kök altındaki modüller; sanal ortam hariç) -> değişme zamanı."""
    top = os.path.abspath(root) + os.sep
    out: Dict[str, float] = {}
    for m in list(sys.modules.values()):
        f = getattr(m, "__file__", None)
        if not f:
            continue
        f = os.path.abspath(f)
        if f.startswith(top) and "site-packages" not in f and os.sep + ".venv" + os.sep not in f and os.path.isfile(f):
            out[f] = os.path.getmtime(f)
    return out


def _stale(sess: Session, g: Graph) -> Optional[str]:
    """Canlı nesneler varken kod değiştiyse nedeni (oturum yeniden başlatılmalı); değişmediyse None."""
    if not sess.sigs:
        return None
    if sess.defs != _defs_sig(g):
        return "tuvaldeki sınıf/fonksiyon tanımı değişti"
    for f, t in sess.mtimes.items():
        if not os.path.isfile(f) or os.path.getmtime(f) != t:
            return os.path.basename(f) + " değişti"
    return None


def _targets(g: Graph, units: Dict[str, Unit], root: int, call: Optional[int]) -> Tuple[set, set]:
    """▶ basılan düğüm için (açıkça çalışacak birimler, yalnız gerekli olanlar). Kartın kendi ▶'ı o birimi her seferinde çalıştırır
    (hücreyi yeniden çalıştırmak gibi); görüntüleyicide bağlı çağrılar çalışır, bağlı nesne ise canlıysa olduğu gibi okunur."""
    rn = g.by_id.get(root) or {}
    key = {"cls": f"c{root}", "fn": f"f{root}", "inst": f"m{root}_{call}" if call is not None else f"i{root}"}.get(rn.get("t"))
    if key:
        return {key} & set(units), set()
    exp, need = set(), set()
    for c in g.conns:
        if int(c["to"].split("|")[0]) != root:
            continue
        nid, h = c["from"].split("|")
        t = (g.by_id.get(int(nid)) or {}).get("t")
        k = f"c{nid}" if t == "cls" else f"f{nid}" if t == "fn" else (f"m{nid}_{h[1:]}" if h[:1] == "m" else f"i{nid}") if t == "inst" else None
        if k in units:
            (need if units[k].kind in ("cls", "inst") else exp).add(k)
    return exp, need


def _plan(sess: Session, g: Graph, gen: Gen, root: Optional[int], call: Optional[int]) -> Dict[str, str]:
    """Oturumda bu istekte ne olacağı: birim -> 'run' | 'reuse'; planda olmayan birim hiç çalışmaz.
    Kök yoksa (tümünü çalıştır) her birim çalışır. Kök varsa hedef birimler ve bağımlılıkları: çağrılar (fonksiyon / metot) çalışır;
    nesneler (sınıf örneği) imzaları değişmediyse canlı halleriyle kalır."""
    units = {u.k: u for u in gen.ordered}
    if root is None:
        exp, clo = set(units), set(units)
    else:
        exp, need = _targets(g, units, root, call)
        clo, todo = set(), list(exp | need)
        while todo:
            k = todo.pop()
            if k not in clo:
                clo.add(k)
                todo.extend(units[k].deps)
    plan: Dict[str, str] = {}
    for u in gen.ordered:   # bağımlılık sırası: bağımlının imzası, bağımlılığın yeni sürümünü görür
        if u.k not in clo:
            continue
        ins = sorted((c["to"], lit(n["kind"], n.get("value"))) for c in g.conns if any(c["to"].startswith(p) for p in u.prefixes)
                     for n in [g.by_id.get(int(c["from"].split("|")[0]))] if n and n["t"] == "inp")
        sig = (u.stmt, tuple(ins), tuple((d, sess.ver.get(d, 0)) for d in u.deps))
        if u.kind in ("cls", "inst") and u.k not in exp and sess.sigs.get(u.k) == sig and sess.ns.get(u.var) is not None:
            plan[u.k] = "reuse"
        else:
            plan[u.k] = "run"
            sess.ver[u.k] = sess.ver.get(u.k, 0) + 1
            sess.sigs[u.k] = sig
    return plan


def run_payload(payload: dict, sess: Optional[Session] = None) -> dict:
    t0 = time.time()
    proj = payload.get("proj") or {}
    root = proj.get("root") or ROOT   # kod bu klasörde çalışır; hazır sınıflar buradan içe aktarılır
    g = Graph(payload["nodes"], payload["conns"], registry(proj["root"], proj.get("dirs") or []) if proj.get("root") else None)
    scope = None if payload.get("scope") is None else set(int(x) for x in payload["scope"])
    mode = payload.get("mode", "run")
    line_target = None
    if mode == "line":
        fn = g.by_id.get(payload["fn"])
        l = (fn or {}).get("lines", [])[payload["line"]] if fn and 0 <= payload["line"] < len(fn.get("lines", [])) else None
        if l is None:
            return {"ok": False, "msg": "satır yok"}
        line_target = (fn["id"], l["id"])
        if scope is None:
            scope = _upstream(g, fn["id"])
    if sess is not None:
        why = _stale(sess, g)
        if why:
            return {"ok": False, "restart": why}
    root_node = payload.get("root")
    call = payload.get("call")   # örnek kartında ▶ basılan metot (kimliği); yoksa kartın kendisi
    force = set()
    if root_node is not None:
        rn = g.by_id.get(root_node) or {}
        if rn.get("t") in ("cls", "inst"):
            force.add(root_node)
            if rn.get("t") == "inst" and call is not None:
                force.add(f"m{root_node}_{call}")
        elif rn.get("t") == "fn" and rn.get("parent") is not None:
            force.update((rn["parent"], root_node))
    if line_target is not None:
        pr = g.by_id.get(line_target[0], {}).get("parent")
        if pr is not None:
            force.add(pr)
    gen = generate(g, scope, run=True, force=force)
    st = State(gen, g)
    plan = _plan(sess, g, gen, root_node, call) if sess is not None else None
    code = _compile(gen, line_target, g, plan)
    ns: Dict[str, Any] = {} if sess is None else sess.ns
    ns.update({"__name__": "__kodsuz__", "_kz_U": {u.k: u for u in gen.units}})
    ns.update({"_kz_begin": st.begin, "_kz_end": st.end, "_kz_enter": st.enter, "_kz_R": st.rec_line, "_kz_C": st.cond, "_kz_W": st.whl, "_kz_ITER": st.iter_, "_kz_P": st.port,
               "_kz_val": st.val, "_kz_obj": st.obj, "_kz_uerr": st.uerr, "_kz_leave": lambda *a: None})
    if root not in sys.path:
        sys.path.insert(0, root)
    os.chdir(root)
    try:
        with contextlib.redirect_stdout(st.stdout):
            _trace_src(g, st)
            exec(code, ns)
    except BaseException as e:   # birim dışı bir şey (ör. import hatası)
        st.errs.append({"node": 0, "title": "program", "msg": f"{type(e).__name__}: {e}"})
        return {"ok": False, "msg": f"{type(e).__name__}: {e}", "code": gen.display()}
    for n in g.nodes:   # girdi kartlarının çıkışı (kablo rozeti / göz ikonu için)
        if n["t"] == "inp" and (scope is None or n["id"] in scope):
            st.values[f"{n['id']}|o"] = enc(eval(lit(n["kind"], n.get("value"))))
    # dönüş değerleri: fn kaydı
    for u in gen.units:
        if u.kind == "fn" and (plan is None or plan.get(u.k) == "run"):
            r = st.fn_rec(u.node)
            r["ret"] = st.values.get(f"{u.node}|r")
    session = None
    if sess is not None:
        for u in gen.ordered:   # kurulamayan nesne (hata → None) canlı sayılmaz: sonraki istekte yeniden denenir
            if plan.get(u.k) == "run" and u.kind in ("cls", "inst") and ns.get(u.var) is None:
                sess.sigs.pop(u.k, None)
        sess.defs, sess.mtimes = _defs_sig(g), _mod_times(root)
        session = {"ran": sorted({u.node for u in gen.ordered if plan.get(u.k) == "run"}), "live": sum(1 for k in sess.sigs if k[0] in "ci"), "restarted": payload.get("fresh")}
    if mode == "line":
        fid, lid = line_target
        e = st.fns.get(fid, {}).get("lines", {}).get(lid)
        if e is None:
            return {"ok": False, "msg": "Satır çalışmadı (üstündeki koşul ya da döngü bu satıra girmiyor)"}
        if e["k"] == "e":
            return {"ok": False, "msg": e["msg"]}
        return {"ok": True, "val": e.get("val", e.get("n"))}
    out_fns = {str(k): {"err": v["err"], "args": v["args"], "ret": v["ret"], "lines": {str(a): b for a, b in v["lines"].items()}} for k, v in st.fns.items()}
    return {"ok": True, "ms": int((time.time() - t0) * 1000), "code": gen.display(), "values": st.values, "fns": out_fns,
            "objs": {str(k): v for k, v in st.objs.items()}, "errs": st.errs, "stdout": st.stdout.getvalue()[-4000:], **({"session": session} if session else {})}


def _upstream(g: Graph, root: int) -> set:
    """Arayüzdeki `upstream` ile aynı: kök + kapladığı/kapsayan düğümler + kablolarla gelen bağımlılıklar."""
    seen: set = set()
    q = [root]
    while q:
        nid = q.pop()
        if nid in seen:
            continue
        seen.add(nid)
        n = g.by_id.get(nid)
        if n:
            if n.get("parent") is not None:
                q.append(n["parent"])
            if n["t"] == "inst" and n.get("cls") is not None:
                q.append(n["cls"])
            q.extend(k["id"] for k in g.nodes if k.get("parent") == nid)
            if n["t"] == "fn":
                q.extend(l["ref"]["id"] for l in n.get("lines", []) if l.get("ref", {}).get("t") == "node")
        q.extend(int(c["from"].split("|")[0]) for c in g.conns if int(c["to"].split("|")[0]) == nid)
    return seen


KERNEL_MARK = "\x00kz "   # oturum yanıt satırının başı (kullanıcı kodunun araya karışan çıktısından ayırmak için)


def _answer(payload: dict, sess: Optional[Session] = None) -> dict:
    try:
        return run_payload(payload, sess)
    except SyntaxError as e:
        return {"ok": False, "msg": f"SyntaxError: {e}"}
    except BaseException as e:   # çalıştırıcının kendi hatası
        return {"ok": False, "msg": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-2000:]}


def kernel() -> None:
    """Oturum döngüsü: stdin'den satır başına bir istek (JSON), stdout'a KERNEL_MARK ile başlayan tek satır yanıt. stdin kapanınca biter."""
    out = sys.stdout
    sys.stdout = open(os.devnull, "w", encoding="utf-8")   # çalıştırma dışındaki çıktı yanıt hattını bozmasın
    sess = Session()
    for line in sys.stdin:
        if not line.strip():
            continue
        out.write(KERNEL_MARK + json.dumps(_answer(json.loads(line), sess), ensure_ascii=False) + "\n")
        out.flush()


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")     # Windows'ta boruyla gelen/giden metin yerel kod sayfasıyla bozulmasın
    sys.stdout.reconfigure(encoding="utf-8")
    if "--kernel" in sys.argv:
        kernel()
        return
    payload = json.loads(sys.stdin.read())
    try:
        res = run_payload(payload)
    except SyntaxError as e:
        res = {"ok": False, "msg": f"SyntaxError: {e}"}
    except BaseException as e:   # çalıştırıcının kendi hatası
        res = {"ok": False, "msg": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-2000:]}
    sys.stdout.write(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
