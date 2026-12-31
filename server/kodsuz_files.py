"""
Tuvali projedeki dosyalara böler: her kartın hedef dosyası (`file`), dosyalar arası otomatik `import`, diske yazma.

Kurallar:
* Sınıf, serbest fonksiyon, girdi ve örnek kartının `file` alanı (köke göre .py yolu) hedefini verir; boşsa DEFAULT_FILE. Metot, sınıfının dosyasına gider.
* Bir kartın ürettiği her satır (tanım + örnek/çağrı satırı) o kartın dosyasına yazılır.
* Bir dosyada kullanılıp başka dosyada tanımlanan adlar için `from <modül> import <ad>` eklenir (kullanım, üretilen kodun sembol tablosundan okunur).
* Tuvalin oluşturduğu dosya OWN_MARK ile başlar ve tümüyle tuvale aittir. Elle yazılmış dosyaya dokunulmaz; tuvalin kodu sonuna
  BLOCK_BEGIN … BLOCK_END arasına eklenir ve her yazışta yalnız bu blok değişir.
"""

import os
import symtable
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from .kodsuz_graph import BLOCK_BEGIN, BLOCK_END, DEFAULT_FILE, OWN_MARK, Gen, Graph, idf, strip_block

FUTURE = "from __future__ import annotations"


def norm_file(f: object) -> Optional[str]:
    """Kartın `file` alanı -> köke göre geçerli .py yolu ('a/b.py'); geçersizse None (varsayılan dosya kullanılır)."""
    if not isinstance(f, str):
        return None
    parts = [p for p in f.replace("\\", "/").split("/") if p]
    if not parts or not parts[-1].endswith(".py") or not all(p.isidentifier() for p in parts[:-1] + [parts[-1][:-3]]):
        return None   # modül yolu olamayan ad (boşluk, '..', tire) içe aktarılamaz
    return "/".join(parts)


def module_of(rel: str) -> str:
    return rel[:-3].replace("/", ".")


def node_file(g: Graph, n: dict) -> str:
    """Düğümün yazılacağı dosya: metot/`__init__` sınıfının dosyasına gider."""
    p = g.by_id.get(n.get("parent")) if n.get("t") == "fn" else None
    return norm_file((p or n).get("file")) or DEFAULT_FILE


@dataclass
class Part:
    """Bir dosyaya düşen kod: girdiler, tanımlar (sınıf/fonksiyon), çalışan satırlar (örnek/çağrı) ve dışarıya verdiği adlar.
    Her parça gösterilen koddaki (gen.display) satır aralığıdır; böylece düğüm -> satır haritası dosyaya taşınabilir."""
    inputs: List[Tuple[int, int]] = field(default_factory=list)
    defs: List[Tuple[int, int]] = field(default_factory=list)
    units: List[Tuple[int, int]] = field(default_factory=list)
    names: Set[str] = field(default_factory=set)

    def body(self, code: List[str]) -> Tuple[str, Dict[int, int]]:
        """Dosya gövdesi ve {gösterilen kod satırı: gövde satırı} eşlemesi (ikisi de 1 tabanlı)."""
        out: List[str] = []
        where: Dict[int, int] = {}
        for pieces, gap in ((self.inputs, 0), (self.defs, 2), (self.units, 0)):
            if not pieces:
                continue
            if out:
                out += ["", ""]   # gruplar arası iki boş satır
            for i, (a, b) in enumerate(pieces):
                if i:
                    out += [""] * gap
                for ln in range(a, b + 1):
                    out.append(code[ln - 1])
                    where[ln] = len(out)
        return "\n".join(out), where


def split(g: Graph, gen: Gen) -> Dict[str, Part]:
    """Gösterilen kodu (gen.display) düğümlerin dosyalarına dağıtır."""
    parts: Dict[str, Part] = {}

    def part(n: Optional[dict]) -> Part:
        return parts.setdefault(node_file(g, n) if n else DEFAULT_FILE, Part())

    for n in g.nodes:
        if n["t"] == "inp" and n["id"] in gen.inp_line:
            p = part(n)
            p.inputs.append((gen.inp_line[n["id"]], gen.inp_line[n["id"]]))
            p.names.add(idf(n["name"]))
    chunks: List[Tuple[int, int, dict]] = [(a, b, g.by_id[c]) for c, (a, b) in gen.cls_range.items()]
    for ln, fid in gen.fdefs.items():   # serbest fonksiyonlar: `def` satırından gövdenin sonuna
        f = g.by_id.get(fid)
        if f is not None and g.by_id.get(f.get("parent")) is None:
            chunks.append((ln, max(ln, gen.fn_range.get(fid, (ln, ln))[1]), f))
    for a, b, n in sorted(chunks, key=lambda x: x[0]):
        p = part(n)
        p.defs.append((a, b))
        p.names.add(idf(n["name"]))
    ln = gen.defs_end
    for u in gen.ordered:
        if not u.shadow:
            k = u.stmt.count("\n") + 1
            p = part(g.by_id.get(u.node))
            p.units.append((ln + 1, ln + k))
            p.names.add(u.var)
            ln += k
    return parts


def free_names(code: str) -> Optional[Set[str]]:
    """Kodda kullanılıp modül düzeyinde tanımlanmayan adlar (başka dosyadan gelmesi gerekenler + yerleşikler). Sözdizimi hatasında None."""
    try:
        top = symtable.symtable(code, "<kodsuz>", "exec")
    except SyntaxError:
        return None
    local = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported()}
    used: Set[str] = set()

    def walk(t: symtable.SymbolTable, is_top: bool) -> None:
        for s in t.get_symbols():
            if s.is_referenced() and (is_top or s.is_global()):
                used.add(s.get_name())
        for c in t.get_children():
            walk(c, False)

    walk(top, True)
    return used - local


def top_names(code: str) -> Set[str]:
    """Elle yazılmış dosyanın modül düzeyinde tanımladığı/içe aktardığı adlar (bloğun bunları yeniden içe aktarması gerekmez)."""
    try:
        top = symtable.symtable(code, "<host>", "exec")
    except SyntaxError:
        return set()
    return {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported()}


@dataclass
class Plan:
    files: Dict[str, str] = field(default_factory=dict)    # köke göre yol -> dosyanın yeni tam metni
    maps: Dict[str, Dict[int, List[Tuple[int, int]]]] = field(default_factory=dict)   # yol -> {düğüm kimliği: dosya metnindeki satır aralıkları}
    modes: Dict[str, str] = field(default_factory=dict)    # yol -> 'own' (tümü tuvalin) | 'block' (elle yazılmış dosyanın sonundaki blok)
    warnings: List[str] = field(default_factory=list)


def _read(path: str) -> Optional[str]:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return None


def plan(root: str, g: Graph, gen: Gen, prev: Optional[List[str]] = None) -> Plan:
    """Yazılacak dosyaların tam metni. `prev`: önceki yazışta tuvalin kod koyduğu dosyalar; artık kullanılmayanlar boşaltılır."""
    parts = split(g, gen)
    code = gen.display().split("\n")
    node_lines = gen.node_lines()
    exports: Dict[str, str] = {c["name"]: c["module"] for c in g.reg.values()}   # ad -> modül; tuvaldeki adlar hazır sınıfın önüne geçer
    for rel, p in parts.items():
        for nm in p.names:
            exports[nm] = module_of(rel)
    out = Plan()
    deps: Dict[str, Set[str]] = {}
    for rel, p in sorted(parts.items()):
        body, where = p.body(code)
        host = _read(os.path.join(root, rel))
        own = rel == DEFAULT_FILE or host is None or host.startswith(OWN_MARK)
        outside = "" if own else strip_block(host)
        need = free_names(body)
        if need is None:
            out.warnings.append(f"{rel}: kodda sözdizimi hatası var, importlar üretilemedi")
            need = set()
        need -= p.names | (set() if own else top_names(outside))
        mods: Dict[str, Set[str]] = {}
        for nm in need:
            if nm in exports and exports[nm] != module_of(rel):
                mods.setdefault(exports[nm], set()).add(nm)
        deps[rel] = {m for m in mods}
        imports = [f"from {m} import {', '.join(sorted(mods[m]))}" for m in sorted(mods)]
        future = FUTURE in gen.header and bool(p.defs)
        if own:
            head = [OWN_MARK] + ([FUTURE] if future else []) + imports
            out.files[rel] = "\n".join(head) + ("\n\n\n" if p.defs else "\n\n") + body + "\n"
        else:
            if future and FUTURE not in outside:
                out.warnings.append(f"{rel}: tür ek açıklamaları için dosyanın başına `{FUTURE}` eklenmeli")
            block = "\n".join([BLOCK_BEGIN] + imports + ([""] if imports else []) + [body, BLOCK_END])
            out.files[rel] = outside.rstrip("\n") + "\n\n\n" + block + "\n"
        out.modes[rel] = "own" if own else "block"
        shift = out.files[rel].count("\n", 0, out.files[rel].rindex(body)) if body else 0   # gövdenin dosyadaki ilk satırından önceki satır sayısı
        fmap: Dict[int, List[Tuple[int, int]]] = {}
        for nid, ranges in node_lines.items():
            for a, b in ranges:
                if a in where and b in where:
                    fmap.setdefault(nid, []).append((where[a] + shift, where[b] + shift))
        out.maps[rel] = fmap
    for rel in prev or []:   # artık hiçbir kartın yazılmadığı dosya: tuvalin dosyası boşalır, elle yazılmış dosyadan blok kalkar
        rel = norm_file(rel)
        if rel is None or rel in parts:
            continue
        host = _read(os.path.join(root, rel))
        if host is None:
            continue
        if host.startswith(OWN_MARK):
            out.files[rel], out.modes[rel] = OWN_MARK + "\n", "own"
        elif BLOCK_BEGIN in host:
            out.files[rel], out.modes[rel] = strip_block(host).rstrip("\n") + "\n", "block"
    by_mod = {module_of(rel): rel for rel in parts}
    for rel in sorted(parts):   # dosyalar birbirini içe aktarıyorsa Python çalışırken hata verir: kullanıcıya söyle
        seen: Set[str] = set()
        stack = [by_mod[m] for m in deps[rel] if m in by_mod]
        while stack:
            cur = stack.pop()
            if cur == rel:
                out.warnings.append(f"{rel}: döngüsel import (dosyalar birbirini içe aktarıyor); birbirine bağlı kartları aynı dosyaya alın")
                break
            if cur not in seen:
                seen.add(cur)
                stack.extend(by_mod[m] for m in deps[cur] if m in by_mod)
    return out


def write(root: str, p: Plan) -> None:
    """Planı diske yazar; içeriği değişmeyen dosyaya dokunmaz (gereksiz yeniden tarama olmasın)."""
    for rel, text in p.files.items():
        path = os.path.join(root, rel)
        if _read(path) == text:
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".tmp", "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(path + ".tmp", path)
