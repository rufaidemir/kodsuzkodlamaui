"""
Hazır (elle yazılmış) sınıfın kaynak dosyasını arayüzden yerinde düzenler.

Dosya tek doğruluk kaynağıdır: arayüz sınıfın parçalarını (bkz. kodsuz_graph.class_parts) gösterir, düzenleme yalnız ilgili satır
aralığını değiştirir; dosyanın geri kalanı (import'lar, yardımcılar, yorumlar, biçim) olduğu gibi kalır. Sonuç geçerli Python değilse
dosyaya dokunulmaz.
"""

import ast
import hashlib
import keyword
import re
import textwrap
from typing import Dict, List, Optional

from .kodsuz_graph import PY_TYPES, Gen, Graph, _ann_type, _class_entry, _default_text, class_parts, find_class, first_line, idf, lit


def _fail(msg: str) -> dict:
    return {"ok": False, "msg": msg}


def _rename(lines: List[str], cls: ast.ClassDef, scope: str, method: str, old: str, new: str) -> int:
    """Sınıfın içinde `old` adını `new` yapar; değişen yer sayısını döndürür. Metin ve yorumlara dokunulmaz.
    scope='param': `method` metodunun parametresi/yerel adı — yalnız o metodun içinde (özellik erişimleri `x.old` hariç);
                   __init__ parametresiyse sınıfın kendi kurucu çağrılarındaki (`cls(old=…)`, `Sınıf(old=…)`) anahtar sözcük de değişir.
    scope='attr' : özellik ya da metot adı — sınıfın her yerindeki `x.old` erişimleri, `def old` ve sınıf düzeyi `old = …` / `old: T` tanımları."""
    hits = set()   # (satır, bayt sütunu)
    fns = [n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
    if scope == "param":
        fn = next((f for f in fns if f.name == method), None)
        for n in ast.walk(fn) if fn else []:
            if (isinstance(n, ast.Name) and n.id == old) or (isinstance(n, ast.arg) and n.arg == old):
                hits.add((n.lineno, n.col_offset))
        if fn is not None and method == "__init__":
            for n in ast.walk(cls):
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in ("cls", cls.name):
                    hits.update((k.lineno, k.col_offset) for k in n.keywords if k.arg == old)
    else:
        for n in ast.walk(cls):
            if isinstance(n, ast.Attribute) and n.attr == old:
                hits.add((n.end_lineno, n.end_col_offset - len(old.encode("utf-8"))))
        for f in fns:
            if f.name == old:
                line = lines[f.lineno - 1]
                m = re.search(r"\bdef\s+" + re.escape(old) + r"\b", line)
                if m:
                    hits.add((f.lineno, len(line[:m.end() - len(old)].encode("utf-8"))))
        for n in cls.body:
            for t in (n.targets if isinstance(n, ast.Assign) else [n.target] if isinstance(n, ast.AnnAssign) else []):
                if isinstance(t, ast.Name) and t.id == old:
                    hits.add((t.lineno, t.col_offset))
    for row, col in sorted(hits, reverse=True):   # sondan başa: aynı satırdaki sütunlar kaymaz
        raw = lines[row - 1].encode("utf-8")      # AST sütunları UTF-8 bayt cinsindendir
        lines[row - 1] = (raw[:col] + new.encode("utf-8") + raw[col + len(old.encode("utf-8")):]).decode("utf-8")
    return len(hits)


def edit_class(name: str, op: dict, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> dict:
    """op: {kind:'part', index, old, code}  — parçanın (class başlığı ya da bir metot) kodunu değiştir; `old` arayüzün gördüğü koddur
                                              (dosya o arada değiştiyse düzenleme reddedilir), boş `code` metodu siler
           {kind:'rename', scope:'param'|'attr', method, old, new} — sınıf içinde ad değişimi (bkz. _rename)
    Dönen: {ok, name (sınıfın yeni adı), file}."""
    found = find_class(name, root, dirs)
    if found is None:
        return _fail("Sınıf bulunamadı: " + name)
    path, rel, cls = found
    with open(path, encoding="utf-8", newline="") as f:
        raw = f.read()
    nl = "\r\n" if "\r\n" in raw else "\n"
    lines = raw.replace("\r\n", "\n").split("\n")
    start = first_line(cls)
    kind = op.get("kind")
    if kind == "part":
        parts = class_parts(cls, lines)
        i = op.get("index")
        if not isinstance(i, int) or not 0 <= i < len(parts) or parts[i]["code"] != op.get("old"):
            return _fail("Dosya bu arada değişmiş; kart yenilendi, yeniden deneyin")
        p = parts[i]
        if p.get("ro"):
            return _fail("Bu parça arayüzden düzenlenemiyor (girintisi alınamayan çok satırlı metin içeriyor)")
        code = str(op.get("code") or "").replace("\r\n", "\n").rstrip()
        if p["kind"] == "head" and not code:
            return _fail("Sınıf başlığı boş olamaz")
        pad = " " * p["ind"]
        lines[p["line"] - 1:p["end"]] = [(pad + l) if l.strip() else "" for l in code.split("\n")] if code else []
    elif kind == "rename":
        old, new = str(op.get("old") or ""), str(op.get("new") or "").strip()
        if not new.isidentifier() or keyword.iskeyword(new):
            return _fail("Geçerli bir ad değil: " + new)
        if new == old:
            return {"ok": True, "name": name, "file": rel}
        if _rename(lines, cls, str(op.get("scope") or "attr"), str(op.get("method") or ""), old, new) == 0:
            return _fail("Sınıfta bu ad geçmiyor: " + old)
    else:
        return _fail("Bilinmeyen işlem")
    text = "\n".join(lines)
    try:
        tree = ast.parse(text)
    except SyntaxError as e:
        return _fail(f"Yazılmadı, sözdizimi hatası (satır {e.lineno}): {e.msg}")
    now = next((n for n in tree.body if isinstance(n, ast.ClassDef) and first_line(n) == start), None)
    if now is None:
        return _fail("Yazılmadı: düzenlemeden sonra sınıf tanımı bulunamıyor")
    with open(path, "w", encoding="utf-8", newline=nl) as f:
        f.write(text)
    return {"ok": True, "name": now.name, "file": rel}


# ---------------------------------------------------------------------------------------------------------------- tuval biçimi
# Hazır sınıf tuvalde sıradan sınıf kartı gibi açılabilir: sınıf düğümü (`src`: dosyadaki adı, modülü, dosyası) + her metot için
# fonksiyon düğümü (`src`: {name, h}). Dosya yine doğruluk kaynağıdır: yalnız tuvalde değiştirilen metot (metni içe aktarıldığı andakinden
# farklı olan) dosyada kendi satır aralığına yazılır. Tuvalde birebir temsil edilemeyen metot `lock` ile işaretlenir ve hiç yazılmaz.

def _expr(src: str) -> Optional[ast.AST]:
    try:
        return ast.parse(src, mode="eval").body
    except SyntaxError:
        return None


def _ann_src(kind: str, ann: Optional[str]) -> str:
    """Ek açıklama metni: arayüzdeki tür değişmediyse dosyadaki yazımı (`ann`), değiştiyse türün karşılığı."""
    if ann is not None and _expr(ann) is not None and _ann_type(_expr(ann)) == kind:
        return ann
    return PY_TYPES.get(kind, "" if kind in ("*", "any", "") else kind)


def _param_src(p: dict) -> str:
    out = idf(p["name"])
    ann = _ann_src(str(p.get("type") or "*"), p.get("ann"))
    d, rdef = str(p.get("def") or "").strip(), p.get("rdef")
    if rdef is not None and _expr(rdef) is not None and (_default_text(_expr(rdef))[0] or "") == d:
        default = rdef                                   # varsayılan değişmedi: dosyadaki yazımı
    else:
        default = lit(p["type"] if p.get("type") in PY_TYPES else "text", d) if d else None
    return out + (": " + ann if ann else "") + ((" = " if ann else "=") + default if default is not None else "")


def emit_method(cls: dict, f: dict, rows: Optional[List[str]] = None) -> str:
    """Fonksiyon düğümünden metot metni (girintisiz). `rows`: üreticinin çıkardığı gövde satırları (blok satırları ve iç kablolar dahil);
    verilmezse düz satırlar. `__init__` (init düğümü) parametrelerini sınıfın girdilerinden alır."""
    if rows is None:
        rows = ["    " * int(l.get("ind") or 0) + str(l.get("text") or "") for l in f.get("lines") or [] if l.get("k") != "b" and str(l.get("text") or "").strip()]
        if not any(not r.lstrip().startswith("#") for r in rows):
            rows.append("pass")
    first = f.get("first", "self")
    ps = ([first] if first else []) + [_param_src(p) for p in (cls["inputs"] if f.get("init") else f.get("params") or [])]
    ret = _ann_src(str(f.get("type") or "*"), f.get("rann"))
    name = "__init__" if f.get("init") else idf(f["name"])
    return "\n".join(["@" + d for d in f.get("deco") or []] + [f"def {name}({', '.join(ps)})" + (f" -> {ret}" if ret else "") + ":"] + ["    " + r for r in rows])


def _sha(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _same(a: str, b: str) -> bool:
    try:
        return ast.dump(ast.parse(a)) == ast.dump(ast.parse(b))
    except SyntaxError:
        return False


def _params(fn: ast.AST, seg) -> tuple:
    """(ilk bağımsız değişken: 'self' / 'cls' / '', parametre satırları). Yalnız konumsal parametreler taşınır; diğerleri (anahtar-yalnız,
    *args, **kwargs) taşınmadığı için o metot birebir temsil edilemez ve kilitlenir."""
    a = fn.args
    pos = list(a.posonlyargs) + list(a.args)
    defaults = [None] * (len(pos) - len(a.defaults)) + list(a.defaults)
    first = pos[0].arg if pos and pos[0].arg in ("self", "cls") else ""
    out = []
    for arg, d in list(zip(pos, defaults))[1 if first else 0:]:
        row = {"id": len(out) + 1, "name": arg.arg, "type": _ann_type(arg.annotation)}
        if arg.annotation is not None:
            row["ann"] = seg(arg.annotation)
        if d is not None:
            row["rdef"] = seg(d)
            if _default_text(d)[0]:
                row["def"] = _default_text(d)[0]
        out.append(row)
    return first, out


def _rows(fn: ast.AST, lines: List[str]) -> List[dict]:
    """Metodun gövdesi -> kod satırları ({id, text, ind}); boş satırlar atlanır."""
    start = fn.body[0].lineno
    if start == fn.lineno:   # `def f(self): return 1`: gövde başlıkla aynı satırda
        return [{"id": 1, "text": ast.get_source_segment("\n".join(lines), fn.body[0]) or "pass"}]
    while start - 1 > fn.lineno and lines[start - 2].strip().startswith("#"):   # ilk deyimin üstündeki yorumlar
        start -= 1
    base, out = fn.col_offset + 4, []
    for l in lines[start - 1:fn.end_lineno]:
        if not l.strip():
            continue
        extra = max(0, len(l) - len(l.lstrip(" ")) - base)
        row = {"id": len(out) + 1, "text": " " * (extra % 4) + l.strip()}
        if extra // 4:
            row["ind"] = extra // 4
        out.append(row)
    return out


def class_nodes(name: str, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> Optional[dict]:
    """Hazır sınıfın tuval biçimi: {cls: sınıf düğümü alanları, fns: [fonksiyon düğümü alanları]} (kimlik ve konumları arayüz verir).
    Girdi ve özellik kimlikleri hazır sınıf kaydındakiyle (registry) aynıdır."""
    found = find_class(name, root, dirs)
    if found is None:
        return None
    path, rel, cls = found
    text = open(path, encoding="utf-8").read()
    lines = text.split("\n")
    def seg(n: ast.AST) -> str:
        """Düğümün dosyadaki yazımı (tırnak biçimi vb. korunur); tek satıra sığmıyorsa yeniden yazılmış hali."""
        if n.lineno != n.end_lineno:
            return ast.unparse(n)
        return lines[n.lineno - 1].encode("utf-8")[n.col_offset:n.end_col_offset].decode("utf-8")

    module = rel[:-3].replace("/", ".")
    entry = _class_entry(cls, module)
    node = {"name": cls.name, "inputs": [], "props": entry["props"], "src": {"name": cls.name, "module": module, "file": rel}}
    fns = []
    for fn in cls.body:
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        first, params = _params(fn, seg)
        f = {"name": fn.name, "type": _ann_type(fn.returns), "params": params, "lines": _rows(fn, lines), "first": first}
        if fn.returns is not None:
            f["rann"] = seg(fn.returns)
        if fn.decorator_list:
            f["deco"] = [seg(d) for d in fn.decorator_list]
        if fn.name == "__init__" and not any(x.get("init") for x in fns):
            f.update(init=True, params=[])
            node["inputs"] = params
        text = emit_method(node, f)
        a = first_line(fn)
        if not _same(text, textwrap.dedent("\n".join(lines[a - 1:fn.end_lineno]))):
            f["lock"] = True   # tuvaldeki hali dosyadakiyle aynı kodu vermiyor: gösterilir ama dosyaya yazılmaz
        f["src"] = {"name": fn.name, "h": _sha(text)}
        fns.append(f)
    return {"cls": node, "fns": fns}


def src_files(g: Graph, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> Dict[str, dict]:
    """Tuvalde açılmış hazır sınıfların kaynak dosyaları: {köke göre yol: {code: dosyanın metni, map: {düğüm kimliği: [[ilk, son]]}, src: True}}.
    Haritada sınıf kartı sınıfın, metot kartı (ada göre) metodun satırlarını gösterir."""
    out: Dict[str, dict] = {}
    for c in g.nodes:
        if c.get("t") != "cls" or not c.get("src"):
            continue
        found = find_class(c["src"]["name"], root, dirs)
        if found is None:
            continue
        path, rel, cls = found
        if rel not in out:
            with open(path, encoding="utf-8") as fh:
                out[rel] = {"code": fh.read(), "map": {}, "src": True}
        fmap = out[rel]["map"]
        fmap[c["id"]] = [[first_line(cls), cls.end_lineno]]
        defs = {n.name: n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
        for f in g.kids(c):
            n = defs.get("__init__" if f.get("init") else idf(f["name"]))
            if n is not None:
                fmap[f["id"]] = [[first_line(n), n.end_lineno]]
    return out


def write_back(g: Graph, gen: Gen, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> List[str]:
    """Tuvalde açılmış hazır sınıfların değişen metotlarını kaynak dosyalarına yazar; uyarıları döndürür.
    Değişmeyen metot (metni içe aktarıldığı andaki gibi) ve kilitli metot dosyada olduğu gibi kalır. Tuvalde silinen metot dosyadan silinmez;
    tuvalde eklenen metot sınıfın sonuna eklenir. Sonuç geçerli Python değilse o dosya yazılmaz."""
    warns: List[str] = []
    for c in g.nodes:
        if c.get("t") != "cls" or not c.get("src"):
            continue
        found = find_class(c["src"]["name"], root, dirs)
        if found is None:
            warns.append(f"{c['src']['name']}: kaynak dosyada bulunamadı (klasörü seçili mi?), yazılmadı")
            continue
        path, rel, cls = found
        with open(path, encoding="utf-8", newline="") as fh:
            raw = fh.read()
        nl = "\r\n" if "\r\n" in raw else "\n"
        lines = raw.replace("\r\n", "\n").split("\n")
        parts = [p for p in class_parts(cls, lines) if p["kind"] == "def"]
        edits = []   # (ilk satır, son satır, yeni satırlar)
        for f in g.kids(c):
            if f.get("lock"):
                continue
            text = emit_method(c, f, gen.src_bodies.get(f["id"]))
            s = f.get("src") or {}
            if s.get("h") == _sha(text):
                continue
            now = "__init__" if f.get("init") else idf(f["name"])
            p = next((p for p in parts if p["name"] == s.get("name", now)), None) or next((p for p in parts if p["name"] == now), None)
            if p is None:   # tuvalde eklenen metot: sınıfın sonuna
                pad = " " * (cls.col_offset + 4)
                edits.append((cls.end_lineno + 1, cls.end_lineno, [""] + [pad + l if l.strip() else "" for l in text.split("\n")]))
            elif p.get("ro"):
                warns.append(f"{rel}: {p['name']} arayüzden yazılamıyor (girintisi alınamayan çok satırlı metin içeriyor)")
            elif p["code"] != text:   # yorum değişikliği de yazılır
                pad = " " * p["ind"]
                edits.append((p["line"], p["end"], [pad + l if l.strip() else "" for l in text.split("\n")]))
        if not edits:
            continue
        for a, b, new in sorted(edits, key=lambda e: -e[0]):
            lines[a - 1:b] = new
        text = "\n".join(lines)
        try:
            ast.parse(text)
        except SyntaxError as e:
            warns.append(f"{rel}: yazılmadı, sözdizimi hatası (satır {e.lineno}): {e.msg}")
            continue
        with open(path, "w", encoding="utf-8", newline=nl) as fh:
            fh.write(text)
    return warns


def sync_src(g: Graph, gen: Gen, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> List[dict]:
    """Tuvalde açılmış hazır sınıfların kaynak dosyalarına göre farkı (dosya tuval dışında değişmiş olabilir); write_back'ten sonra çağrılır,
    arayüz farkı tuvale uygular. Sınıf başına {id, set, add, del, src, props?, known?} (yalnız farkı olan sınıflar):
      set  : [{id, fn, inputs?}] tuvalde değişmemiş (ya da kilitli) ama dosyada değişmiş metot: kart dosyadaki haliyle yenilenir
      add  : [{fn, inputs?}] dosyaya eklenmiş metot (`known`'da yok: tuvalde silinmiş metot geri gelmez)
      del  : [fn kimliği] tuvalde değişmemiş, dosyadan kalkmış metot
      src  : [{id, src}] tuvaldeki hali dosyadakiyle aynı olan metodun güncel özeti (sonraki dosya değişikliği fark edilsin)
      props: dosyada olup kartta olmayan özellikler;  known: dosyadaki metot adları (kartta `src.known` olarak saklanır)
    Tuvalde değişmiş ve dosyaya yazılamamış metoda dokunulmaz. Sınıfta aynı adla birden çok tanım (ör. property + setter) eşitlenmez."""
    out: List[dict] = []
    for c in g.nodes:
        if c.get("t") != "cls" or not c.get("src"):
            continue
        fresh = class_nodes(c["src"]["name"], root, dirs)
        if fresh is None:
            continue
        names = [f["src"]["name"] for f in fresh["fns"]]
        files = {f["src"]["name"]: f for f in fresh["fns"] if names.count(f["src"]["name"]) == 1}
        with_inputs = lambda f, d: {**d, "inputs": fresh["cls"]["inputs"]} if f.get("init") else d
        d: dict = {"id": c["id"], "set": [], "add": [], "del": [], "src": []}
        used = set()
        for f in g.kids(c):
            s = f.get("src") or {}
            now = "__init__" if f.get("init") else idf(f["name"])
            if names.count(s.get("name", now)) > 1 or names.count(now) > 1:
                used.update((s.get("name", now), now))
                continue
            ff = files.get(s.get("name", now)) or files.get(now)
            plain = _sha(emit_method(c, f))
            hs = {plain} if f.get("lock") else {plain, _sha(emit_method(c, f, gen.src_bodies.get(f["id"])))}
            clean = bool(f.get("lock")) or s.get("h") in hs
            if ff is None:
                if s and clean:
                    d["del"].append(f["id"])
                continue
            used.add(ff["src"]["name"])
            if ff["src"]["h"] in hs:
                if s != ff["src"]:
                    d["src"].append({"id": f["id"], "src": ff["src"]})
            elif clean:
                d["set"].append(with_inputs(ff, {"id": f["id"], "fn": ff}))
        known = c["src"].get("known")
        d["add"] = [with_inputs(f, {"fn": f}) for n, f in files.items() if n not in used and (known is None or n not in known)]
        have = {p.get("name") for p in c.get("props") or []}
        props = [p for p in fresh["cls"]["props"] if p["name"] not in have]
        if props:
            d["props"] = props
        if names != known:
            d["known"] = names
        if len(d) > 5 or any(d[k] for k in ("set", "add", "del", "src")):
            out.append(d)
    return out
