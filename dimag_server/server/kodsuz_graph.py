"""
Kodsuz kodlama arayüzünün grafiğinden Python kodu üretir (sözleşme: docs/KODSUZ_SOZLESME.md).

Grafik = arayüzün durumu (düğümler + kablolar). Üretilen kod hem sağ paneldeki "Kod" görünümüdür hem de çalıştırılan programdır:
gösterilen kod ile çalışan kod aynıdır (çalıştırma yalnız hata yakalama + değer kaydı için sarmalar ekler, bkz. kodsuz_runner.py).

Kod üç parçadan oluşur: üst bilgi (import + girdi değişkenleri), tanımlar (sınıflar + serbest fonksiyonlar), birimler
(sınıf örneği / fonksiyon çağrısı / örnek düğümü + metot çağrısı; bağımlılık sırasına dizilir). Tanım satırlarının
numarası kaynak haritasına (`smap`) yazılır: hata ve satır değerleri arayüzdeki satıra buradan bağlanır.
"""

import ast
import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REG_PKG = "siniflar"   # proje seçilmediğinde hazır sınıfların okunduğu klasör (SOP §7)

PY_TYPES = {"text": "str", "int": "int", "float": "float", "list": "list", "bool": "bool"}   # arayüz türü -> Python ek açıklaması
OPS = {"mul": "*", "add": "+", "matmul": "@"}
OP_PORTS = {"mul": ("a", "b"), "add": ("a", "b"), "matmul": ("A", "B")}


def idf(name: Any) -> str:
    """Arayüzdeki ad -> Python tanımlayıcısı (boşluklar alt çizgi; boşsa '_')."""
    return re.sub(r"\s+", "_", str(name or "").strip()) or "_"


def _num(text: str, integer: bool):
    t = str(text or "").strip()
    if integer:
        m = re.match(r"^[+-]?\d+", t)
        return int(m.group(0)) if m else 0
    try:
        return float(t.replace(",", "."))
    except ValueError:
        return 0.0


def lit(kind: str, value: Any) -> str:
    """Türüne göre Python değişmezi (girdi kartı değeri / varsayılan değer)."""
    if kind == "text":
        return json.dumps(str(value or ""), ensure_ascii=False)
    if kind == "int":
        return str(_num(value, True))
    if kind == "float":
        return repr(float(_num(value, False)))
    items = [t.strip() for t in str(value or "").split(",") if t.strip() != ""]
    out = []
    for t in items:
        try:
            float(t)
            out.append(t)
        except ValueError:
            out.append(json.dumps(t, ensure_ascii=False))
    return "[" + ", ".join(out) + "]"


# ---------------------------------------------------------------------------------------------------------------- hazır sınıf kaydı

_REG_CACHE: Dict[str, Any] = {"stamp": None, "classes": [], "functions": []}


def _ann_type(node: Optional[ast.AST]) -> str:
    """Python ek açıklaması -> arayüz türü (bilinmeyen = yazıldığı gibi; yok = '*')."""
    if node is None:
        return "*"
    if isinstance(node, ast.Constant):
        return "*" if node.value is None else (_ann_type(ast.parse(node.value, mode="eval").body) if isinstance(node.value, str) else "*")
    if isinstance(node, ast.Name):
        return {"str": "text", "int": "int", "float": "float", "bool": "bool", "list": "list", "List": "list", "Sequence": "list", "Any": "any"}.get(node.id, node.id)
    if isinstance(node, ast.Attribute):
        return node.attr
    if isinstance(node, ast.Subscript):
        base = _ann_type(node.value)
        if base == "Optional":
            return _ann_type(node.slice)
        return {"list": "list", "Tuple": "any", "tuple": "any", "Dict": "any", "dict": "any"}.get(base, base)
    return "*"


def _default_text(node: Optional[ast.AST]) -> Tuple[Optional[str], bool]:
    """Varsayılan değer metni ve 'isteğe bağlı mı'. None varsayılanı: isteğe bağlı ama metin yok."""
    if node is None:
        return None, False
    try:
        v = ast.literal_eval(node)
    except Exception:
        return None, True
    if v is None:
        return None, True
    return str(v), True


def _class_entry(cls: ast.ClassDef, module: str) -> dict:
    init = next((n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "__init__"), None)
    inputs, props, methods = [], [], []

    def params(fn: ast.FunctionDef) -> List[dict]:
        a = fn.args
        pos = list(a.posonlyargs) + list(a.args)
        defaults = [None] * (len(pos) - len(a.defaults)) + list(a.defaults)
        rows = list(zip(pos, defaults)) + list(zip(a.kwonlyargs, a.kw_defaults))
        out = []
        for arg, d in rows:
            if arg.arg in ("self", "cls", "device"):   # device satırda anlamsız
                continue
            text, opt = _default_text(d)
            row = {"id": len(out) + 1, "name": arg.arg, "type": _ann_type(arg.annotation)}
            if text is not None:
                row["def"] = text
            if opt:
                row["opt"] = True
            out.append(row)
        return out

    if init is not None:
        inputs = params(init)
        seen: Set[str] = set()
        for n in ast.walk(init):
            targets = []
            if isinstance(n, ast.Assign):
                targets = n.targets
            elif isinstance(n, ast.AnnAssign):
                targets = [n.target]
            for t in targets:
                if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == "self" and not t.attr.startswith("_") and t.attr not in seen:
                    seen.add(t.attr)
                    props.append({"id": len(props) + 1, "name": t.attr, "type": _ann_type(n.annotation) if isinstance(n, ast.AnnAssign) else "*"})
    for n in cls.body:
        if isinstance(n, ast.FunctionDef) and not n.name.startswith("_") and not n.decorator_list:
            methods.append({"id": len(methods) + 1, "name": n.name, "type": _ann_type(n.returns), "params": params(n)})
        elif isinstance(n, ast.FunctionDef) and n.name == "forward":   # torch sınıflarında forward esas iştir
            methods.append({"id": len(methods) + 1, "name": n.name, "type": _ann_type(n.returns), "params": params(n)})
    doc = (ast.get_docstring(cls) or "").strip().split("\n")[0]
    return {"name": cls.name, "module": module, "doc": doc, "inputs": inputs, "props": props, "methods": methods}


DESIGN_NAME = "kodsuz_tasarim"            # tuvalin grafiği: <kök>/<ad>.json
DEFAULT_FILE = DESIGN_NAME + ".py"        # dosyası seçilmemiş kartların yazıldığı dosya
OWN_MARK = "# kodsuz: bu dosyayı tuval üretir; elle düzenleme (her kayıtta yeniden yazılır)"
BLOCK_BEGIN = "# >>> kodsuz: tuvalin ürettiği blok; elle düzenleme (her kayıtta yeniden yazılır)"
BLOCK_END = "# <<< kodsuz"


def strip_block(text: str) -> str:
    """Elle yazılmış dosyadan tuvalin bloğunu (BLOCK_BEGIN … BLOCK_END) çıkarır; geriye kullanıcının kodu kalır."""
    a = text.find(BLOCK_BEGIN)
    if a < 0:
        return text
    b = text.find(BLOCK_END, a)
    return text[:a] + (text[b + len(BLOCK_END):].lstrip("\n") if b >= 0 else "")


def _skip_dir(path: str, name: str) -> bool:
    """Taranmayan klasör: gizli/özel adlı, node_modules ya da sanal ortam (pyvenv.cfg)."""
    return name.startswith((".", "_")) or name == "node_modules" or os.path.exists(os.path.join(path, "pyvenv.cfg"))


def _is_module(f: str) -> bool:
    """İçe aktarılabilir, kullanıcıya gösterilen modül dosyası (özel adlı `_x.py`, `__init__.py` değil)."""
    return f.endswith(".py") and not f.startswith("_") and f[:-3].isidentifier()


def _py_files(root: str, dirs: List[str]) -> List[Tuple[str, str]]:
    """Seçili klasörlerdeki (alt klasörleriyle) içe aktarılabilir .py dosyaları: (tam yol, modül adı)."""
    root = os.path.abspath(root)
    out: Dict[str, str] = {}
    for d in dirs:
        top = os.path.abspath(os.path.join(root, d))
        if os.path.commonpath([root, top]) != root or not os.path.isdir(top):   # kök dışına çıkan ya da olmayan seçim
            continue
        for cur, subs, files in os.walk(top):
            subs[:] = sorted(x for x in subs if not _skip_dir(os.path.join(cur, x), x))
            rel = os.path.relpath(cur, root)
            parts = [] if rel == "." else rel.split(os.sep)
            if not all(x.isidentifier() for x in parts):   # modül yolu olamaz
                continue
            for f in sorted(files):
                if _is_module(f):
                    out[os.path.join(cur, f)] = ".".join(parts + [f[:-3]])
    return sorted(out.items())


def _owned(path: str) -> bool:
    """Dosyayı tuval mi üretmiş (ilk satırı OWN_MARK)?"""
    try:
        with open(path, encoding="utf-8") as f:
            return f.readline().rstrip("\n") == OWN_MARK
    except (OSError, UnicodeDecodeError):
        return False


def project_tree(root: str) -> List[dict]:
    """Proje dosya ağacı: içinde .py bulunan klasörler ve modül dosyaları: [{dir, files:[{name, own}]}]. Kökün kendisi dir=''.
    own: dosyayı tuval üretmiş (kartlar oraya yazılır); diğerleri elle yazılmış dosyalardır."""
    root = os.path.abspath(root)
    out = []
    for cur, subs, files in os.walk(root):
        subs[:] = sorted(x for x in subs if not _skip_dir(os.path.join(cur, x), x))
        if any(f.endswith(".py") for f in files):   # yalnız __init__.py içeren (yeni açılmış) paket de listelenir
            rel = os.path.relpath(cur, root)
            out.append({"dir": "" if rel == "." else rel.replace(os.sep, "/"),
                        "files": [{"name": f, "own": _owned(os.path.join(cur, f))} for f in sorted(files, key=str.lower) if _is_module(f)]})
    return out


DATA_DIR = "data"            # projenin veri klasörü (köke göre); sol panelde listelenir
DATA_PREVIEW = 64 * 1024     # önizlemede okunan en çok bayt
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")   # görüntüleyici kartının resim olarak gösterdiği dosyalar


def _inside(top: str, full: str) -> Optional[str]:
    """`full`, `top` klasörünün içindeyse kendisi; dışına çıkıyorsa None."""
    try:
        return full if os.path.commonpath([top, full]) == top else None
    except ValueError:   # başka sürücü
        return None


def _data_path(root: str, path: str = "") -> Optional[str]:
    """Veri klasörünün (ya da içindeki `path` dosyasının) tam yolu; veri klasörünün dışına çıkıyorsa None."""
    top = os.path.abspath(os.path.join(root, DATA_DIR))
    return _inside(top, os.path.abspath(os.path.join(root, path)) if path else top)


def project_file(root: str, path: str) -> Optional[str]:
    """Proje içindeki dosyanın tam yolu (`path` köke göre ya da mutlak: kod proje kökünde çalışır); proje dışındaysa ya da dosya değilse None."""
    top = os.path.abspath(root)
    full = _inside(top, os.path.abspath(os.path.join(top, path)))
    return full if full and os.path.isfile(full) else None


def project_data(root: str) -> List[dict]:
    """Veri klasöründeki dosyalar (alt klasörleriyle): [{path (köke göre), size}]."""
    top = _data_path(root)
    out = []
    for cur, subs, files in os.walk(top):
        subs[:] = sorted(x for x in subs if not _skip_dir(os.path.join(cur, x), x))
        for f in sorted(files, key=str.lower):
            full = os.path.join(cur, f)
            out.append({"path": os.path.relpath(full, root).replace(os.sep, "/"), "size": os.path.getsize(full)})
    return out


def data_preview(root: str, path: str) -> Optional[dict]:
    """Veri dosyasının başı: {path, size, text, cut, binary}. Dosya büyükse yalnız ilk DATA_PREVIEW bayt okunur (cut);
    ikili dosyanın (NUL baytı içeren) metni verilmez."""
    full = _data_path(root, path)
    if not full or not os.path.isfile(full):
        return None
    return _preview(full, path)


def _preview(full: str, path: str) -> dict:
    size = os.path.getsize(full)
    with open(full, "rb") as f:
        raw = f.read(DATA_PREVIEW)
    binary = b"\0" in raw
    text = "" if binary else raw.decode("utf-8", errors="ignore" if size > len(raw) else "replace")   # kesik okumada yarım kalan son karakter atılır
    return {"path": path, "size": size, "text": text, "cut": size > len(raw), "binary": binary}


def file_preview(root: str, path: str) -> Optional[dict]:
    """Proje içindeki dosyanın görüntüleyici kartı için önizlemesi: {path, size, mtime, image} + resim değilse {text, cut, binary}
    (bkz. data_preview). Resmin kendisi ayrı istenir (mtime adresine eklenir: yeniden üretilen resim yenilensin)."""
    full = project_file(root, path)
    if not full:
        return None
    if os.path.splitext(full)[1].lower() in IMAGE_EXT:
        return {"path": path, "size": os.path.getsize(full), "mtime": os.path.getmtime(full), "image": True}
    return {**_preview(full, path), "mtime": os.path.getmtime(full), "image": False}


def _fn_entry(fn: ast.FunctionDef, module: str) -> dict:
    """Modül düzeyindeki fonksiyon: {name, module, doc, params:[varsayılansız parametre adları], sig}."""
    a = fn.args
    pos = list(a.posonlyargs) + list(a.args)
    required = [x.arg for x in pos[:len(pos) - len(a.defaults)]] + [x.arg for x, d in zip(a.kwonlyargs, a.kw_defaults) if d is None]
    doc = (ast.get_docstring(fn) or "").strip().split("\n")[0]
    return {"name": fn.name, "module": module, "doc": doc, "params": required, "sig": f"{fn.name}({ast.unparse(a)})"}


def _scan(root: Optional[str], dirs: Optional[List[str]]) -> Dict[str, List[dict]]:
    """Koddaki hazır öğeler (kaynağı AST ile okur; modül içe aktarılmaz): sınıflar ve modül düzeyi fonksiyonlar.
    Proje verilmezse siniflar/; verilirse yalnız seçili klasörler. Dosya değişince yenilenir."""
    if root is None:
        root, dirs = ROOT, [REG_PKG]
    files = _py_files(root, dirs or [])
    stamp = (os.path.abspath(root), tuple((f, os.path.getmtime(f)) for f, _ in files))
    if _REG_CACHE["stamp"] == stamp:
        return _REG_CACHE
    classes, functions = [], []
    for f, module in files:
        try:
            text = open(f, encoding="utf-8").read()
            if text.startswith(OWN_MARK):   # tuvalin ürettiği dosya: sınıfları zaten tuvalde kart olarak var
                continue
            tree = ast.parse(strip_block(text))
        except (SyntaxError, UnicodeDecodeError):
            continue
        lines = text.split("\n")
        for n in tree.body:
            if isinstance(n, ast.ClassDef) and not n.name.startswith("_"):
                classes.append({**_class_entry(n, module), "parts": class_parts(n, lines)})
            elif isinstance(n, ast.FunctionDef) and not n.name.startswith("_"):
                functions.append(_fn_entry(n, module))
    _REG_CACHE.update(stamp=stamp, classes=classes, functions=functions)
    return _REG_CACHE


def registry(root: Optional[str] = None, dirs: Optional[List[str]] = None) -> List[dict]:
    """Koddaki hazır sınıflar (bkz. _scan)."""
    return _scan(root, dirs)["classes"]


def registry_functions(root: Optional[str] = None, dirs: Optional[List[str]] = None) -> List[dict]:
    """Koddaki modül düzeyi fonksiyonlar (bkz. _scan); tuvale, onu çağıran fonksiyon kartı olarak alınır."""
    return _scan(root, dirs)["functions"]


def first_line(n: ast.AST) -> int:
    """Tanımın ilk satırı (dekoratörleri dahil)."""
    return min([n.lineno] + [d.lineno for d in n.decorator_list])


def _relations(fn: ast.AST, members: Set[str]) -> dict:
    """Metodun sınıfın geri kalanıyla ilişkisi: okuduğu (`reads`) ve yazdığı (`writes`) özellikler, kullandığı diğer metotlar (`uses`).
    Yalnız `self.x` / `cls.x` erişimleri sayılır; adlar kodda ilk geçtikleri sırayla."""
    called = {id(n.func) for n in ast.walk(fn) if isinstance(n, ast.Call)}
    out: Dict[str, List[str]] = {"reads": [], "writes": [], "uses": []}
    hits = [n for n in ast.walk(fn) if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id in ("self", "cls")]
    for n in sorted(hits, key=lambda n: (n.lineno, n.col_offset)):
        k = "uses" if n.attr in members or id(n) in called else "writes" if isinstance(n.ctx, ast.Store) else "reads"
        if n.attr not in out[k]:
            out[k].append(n.attr)
    return {k: v for k, v in out.items() if v}


def class_parts(cls: ast.ClassDef, lines: List[str]) -> List[dict]:
    """Sınıfın kaynak parçaları (arayüzdeki kaynak görünümü ve yerinde düzenleme için): 'head' = class satırından ilk metoda kadar
    (belge metni, sınıf düzeyi atamalar), 'def' = her metot (dekoratörleriyle). `code` girintisi alınmış kaynaktır; `line`–`end` dosyadaki
    satır aralığı, `ind` girinti. `ro`: girintisi alınamayan satır içerir (ör. sola dayalı çok satırlı metin), düzenlenemez.
    Metotta ayrıca `sig` (tek satırlık imza) ve sınıf içi ilişkileri (bkz. _relations)."""
    fns = [n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
    members = {f.name for f in fns}
    info = {id(f): {"sig": f"({ast.unparse(f.args)})" + (f" -> {ast.unparse(f.returns)}" if f.returns else ""), **_relations(f, members)} for f in fns}
    head_end = first_line(fns[0]) - 1 if fns else cls.end_lineno
    while head_end > cls.lineno and not lines[head_end - 1].strip():
        head_end -= 1
    spans = [("head", cls.name, first_line(cls), head_end, cls.col_offset, {})] + [("def", f.name, first_line(f), f.end_lineno, f.col_offset, info[id(f)]) for f in fns]
    out = []
    for kind, name, a, b, ind, extra in spans:
        seg, pad = lines[a - 1:b], " " * ind
        part = {"kind": kind, "name": name, "line": a, "end": b, "ind": ind, "code": "\n".join(l[ind:] if l.startswith(pad) else l for l in seg), **extra}
        if any(l.strip() and not l.startswith(pad) for l in seg):
            part["ro"] = True
        out.append(part)
    return out


def find_class(name: str, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> Optional[Tuple[str, str, ast.ClassDef]]:
    """Hazır sınıfın (dosya yolu, köke göre yol, AST düğümü) üçlüsü. Tarama kuralları _scan ile aynıdır."""
    if root is None:
        root, dirs = ROOT, [REG_PKG]
    for f, _ in _py_files(root, dirs or []):
        try:
            text = open(f, encoding="utf-8").read()
            if text.startswith(OWN_MARK):
                continue
            tree = ast.parse(strip_block(text))
        except (SyntaxError, UnicodeDecodeError):
            continue
        for n in tree.body:
            if isinstance(n, ast.ClassDef) and n.name == name:
                return f, os.path.relpath(f, root).replace(os.sep, "/"), n
    return None


def class_source(name: str, root: Optional[str] = None, dirs: Optional[List[str]] = None) -> Optional[dict]:
    """Hazır sınıfın kaynak kodu: {file (köke göre), line (ilk satır, 1 tabanlı), code}."""
    found = find_class(name, root, dirs)
    if found is None:
        return None
    path, rel, cls = found
    lines = open(path, encoding="utf-8").read().split("\n")
    return {"file": rel, "line": first_line(cls), "code": "\n".join(lines[first_line(cls) - 1:cls.end_lineno])}


# ---------------------------------------------------------------------------------------------------------------- grafik

class Graph:
    def __init__(self, nodes: List[dict], conns: List[dict], reg: Optional[List[dict]] = None):
        self.nodes = nodes
        self.conns = conns
        self.by_id: Dict[int, dict] = {n["id"]: n for n in nodes}
        self.reg: Dict[str, dict] = {c["name"]: c for c in (reg if reg is not None else registry())}

    # -- sorgular
    def conn_to(self, key: str) -> Optional[dict]:
        return next((c for c in self.conns if c["to"] == key), None)

    def conns_to_prefix(self, prefix: str) -> List[dict]:
        return [c for c in self.conns if c["to"].startswith(prefix)]

    def kids(self, cls: dict) -> List[dict]:
        return [n for n in self.nodes if n["t"] == "fn" and n.get("parent") == cls["id"]]

    def methods(self, cls: dict) -> List[dict]:
        return [n for n in self.kids(cls) if not n.get("init")]

    def init_of(self, cls: dict) -> Optional[dict]:
        return next((n for n in self.kids(cls) if n.get("init")), None)

    def inst_class(self, inst: dict) -> Optional[dict]:
        """Örnek düğümünün sınıfı: grafikteki sınıf kartı ya da hazır sınıf (sahte sınıf sözlüğü: methods = fn benzeri)."""
        if inst.get("cls") is not None:
            return self.by_id.get(inst["cls"])
        r = self.reg.get(inst.get("reg"))
        if r is None:
            return None
        return {"id": None, "t": "cls", "name": r["name"], "inputs": r["inputs"], "props": r["props"], "reg": r,
                "_methods": [{"id": m["id"], "t": "fn", "name": m["name"], "type": m["type"], "params": m["params"], "lines": []} for m in r["methods"]]}

    def inst_methods(self, inst: dict, cls: dict) -> List[dict]:
        return cls["_methods"] if cls.get("reg") else self.methods(cls)

    def inner_input(self, fn: dict, p: dict) -> Optional[dict]:
        """Parametre sınıfın girdisinden iç kabloyla (n:) besleniyorsa o girdi."""
        c = self.conn_to(f"{fn['id']}|a:{p['id']}")
        if not c or c["from"].split("|")[1][:1] != "n":
            return None
        cl = self.by_id.get(int(c["from"].split("|")[0]))
        h = c["from"].split("|")[1]
        return next((i for i in (cl or {}).get("inputs", []) if i["id"] == int(h[2:])), None) if cl else None

    def asg_name(self, text: str) -> Optional[str]:
        """Düz satır `ad = ...` atamasıysa atanan ad (satırın çıkış tutamacı)."""
        m = re.match(r"^\s*([A-Za-z_]\w*)(?:\s*:\s*[^=]+?)?\s*=(?!=)\s*(.+)$", str(text or ""))
        if not m or m.group(1) in ("return", "if", "for", "while", "def", "class", "elif", "else", "import", "from", "print", "break", "continue", "lambda"):
            return None
        return m.group(1)


@dataclass
class Unit:
    k: str                       # c<id> | f<id> | i<id> | m<instId>_<fnId>
    kind: str                    # cls | fn | inst | imeth
    node: int
    stmt: str                    # `değişken = ifade`
    var: str
    prefixes: List[str]          # bağımlılık için: bu önekle başlayan kabloların kaynakları
    extra: List[str] = field(default_factory=list)
    begin: Optional[int] = None  # çalıştırırken kendi çalışması kaydedilecek fonksiyon kimliği
    recs: List[Tuple[str, str]] = field(default_factory=list)   # (tutamaç anahtarı, kayıt ifadesi)
    objkey: Optional[int] = None
    shadow: bool = False         # yalnız çalıştırma için (gösterilen kodda yok)
    title: str = ""
    deps: List[str] = field(default_factory=list)   # önce çalışması gereken birimler (kablolar + sahip nesne); oturumda kapanış hesabı için


@dataclass
class Gen:
    header: List[str] = field(default_factory=list)
    defs: List[str] = field(default_factory=list)
    units: List[Unit] = field(default_factory=list)
    smap: Dict[int, Tuple[int, int]] = field(default_factory=dict)     # kod satırı -> (fn kimliği, satır kimliği)
    fdefs: Dict[int, int] = field(default_factory=dict)               # `def` satırı -> fn kimliği
    bmeta: Dict[int, dict] = field(default_factory=dict)              # satır kimliği -> {'in': {port: ifade}, 'out': {port: ifade}}
    line_src: Dict[Tuple[int, int], Tuple[int, str]] = field(default_factory=dict)   # (fn, satır kimliği) -> (dizin 1 tabanlı, kaynak metin)
    fn_range: Dict[int, Tuple[int, int]] = field(default_factory=dict)   # fn kimliği -> (ilk kod satırı, son kod satırı)
    ordered: List[Unit] = field(default_factory=list)
    inp_line: Dict[int, int] = field(default_factory=dict)              # girdi düğümü -> üst bilgideki kod satırı
    cls_range: Dict[int, Tuple[int, int]] = field(default_factory=dict)  # sınıf düğümü -> (class satırı, son satır)
    src_bodies: Dict[int, List[str]] = field(default_factory=dict)       # kaynağı dosyada duran sınıfın metodu -> gövde satırları (girintisiz)

    def node_lines(self) -> Dict[int, List[Tuple[int, int]]]:
        """Düğüm kimliği -> gösterilen koddaki (display) 1 tabanlı satır aralıkları: arayüz seçili kartın kodunu bununla vurgular."""
        out: Dict[int, List[Tuple[int, int]]] = {}
        for nid, ln in self.inp_line.items():
            out.setdefault(nid, []).append((ln, ln))
        for nid, r in self.cls_range.items():
            out.setdefault(nid, []).append(r)
        for ln, fid in self.fdefs.items():
            out.setdefault(fid, []).append((ln, ln))
        for fid, (a, b) in self.fn_range.items():
            if b >= a:
                out.setdefault(fid, []).append((a, b))
        ln = self.defs_end
        for u in self.ordered:
            if u.shadow:
                continue
            n = u.stmt.count("\n") + 1
            out.setdefault(u.node, []).append((ln + 1, ln + n))
            ln += n
        return out

    def display(self) -> str:
        body = self.header + self.defs + [u.stmt for u in self.ordered if not u.shadow]
        return "\n".join(body).rstrip("\n") + "\n" if body else ""

    @property
    def defs_end(self) -> int:
        return len(self.header) + len(self.defs)


def generate(g: Graph, scope: Optional[Set[int]] = None, run: bool = False, force: Optional[Set[int]] = None) -> Gen:
    """Grafikten kod. run=True: çalıştırma için bağlanmamış sınıf/fonksiyonlara da birim (gölge) eklenir; scope: yalnız bu düğümler;
    force: örneği olsa da tekil örneği üretilecek sınıf kimlikleri (kullanıcı o sınıfı/metodunu açıkça çalıştırdı) ve açıkça çalıştırılan metot."""
    gen = Gen()
    nodes, conns = g.nodes, g.conns
    by_id = g.by_id
    cls_list = [n for n in nodes if n["t"] == "cls"]
    inst_nodes = [n for n in nodes if n["t"] == "inst"]
    in_scope = (lambda nid: True) if scope is None else (lambda nid: nid in scope)

    def akey(n: dict, m: dict, p: dict) -> str:
        return f"{n['id']}|a{m['id']}_{p['id']}"

    def inst_var(c: dict) -> str:
        return idf(c["name"]).lower()

    def is_prop(f: dict) -> bool:
        """Dosyadan gelen `@property` metodu: çağrılmaz, özellik gibi okunur."""
        return "property" in (f.get("deco") or [])

    def cname(c: dict) -> str:
        """Koddaki sınıf adı: kaynağı dosyada duran sınıfta (src) dosyadaki ad, yoksa kartın adı."""
        return c["src"]["name"] if c.get("src") else idf(c["name"])

    def fn_var(f: dict) -> str:
        p = by_id.get(f.get("parent"))
        return f"{inst_var(p)}_{idf(f['name'])}" if p else f"{idf(f['name'])}_sonuc"

    def src_expr(key: str) -> str:
        nid, h = key.split("|")
        n = by_id.get(int(nid))
        if n is None:
            return "None"
        if h[:1] == "b":
            _, lid, pk = h.split(":")
            ln = next((x for x in n["lines"] if x["id"] == int(lid)), None)
            if ln is None:
                return "None"
            if ln.get("k") != "b":
                return g.asg_name(ln.get("text")) or "None"
            v = idf(ln.get("v") or f"v{ln['id']}")
            if pk[:1] == "o":
                t = by_id.get((ln.get("ref") or {}).get("id"))
                p = next((x for x in (t or {}).get("props", []) if x["id"] == int(pk[1:])), None)
                return f"{v}.{idf(p['name'] if p else None)}"
            return v
        if n["t"] == "inp":
            return idf(n["name"])
        if n["t"] == "inst":
            c2 = g.inst_class(n)
            if h == "s":
                return idf(n["name"])
            if h[:2] == "p:":
                p = next((x for x in c2["props"] if x["id"] == int(h[2:])), None)
                return f"{idf(n['name'])}.{idf(p['name'] if p else None)}"
            f2 = next((m for m in g.inst_methods(n, c2) if m["id"] == int(h[1:])), None)
            return f"{idf(n['name'])}_{idf(f2['name'] if f2 else None)}"
        if n["t"] == "fn":
            return fn_var(n)
        p = next((x for x in n["props"] if x["id"] == int(h[2:])), None)
        return f"{inst_var(n)}.{idf(p['name'] if p else None)}"

    def into(key: str) -> Optional[str]:
        c = g.conn_to(key)
        return src_expr(c["from"]) if c else None

    def fn_used(f: dict) -> bool:
        if any(c["from"] == f"{f['id']}|r" for c in conns):
            return True
        return any(not g.inner_input(f, p) and any(c["to"] == f"{f['id']}|a:{p['id']}" for c in conns) for p in f["params"])

    # ------------------------------------------------------------------ üst bilgi: import + girdi değişkenleri
    imports: Dict[str, Set[str]] = {}
    for n in inst_nodes:
        if n.get("reg") and g.reg.get(n["reg"]):
            imports.setdefault(g.reg[n["reg"]]["module"], set()).add(n["reg"])
    for c in cls_list:
        if c.get("src"):   # tanımı kendi dosyasında durur (yazımı: kodsuz_src.write_back); program onu içe aktarır
            imports.setdefault(c["src"]["module"], set()).add(c["src"]["name"])

    def needs_future() -> bool:
        def non_basic(t: str) -> bool:
            return t not in PY_TYPES and t not in ("*", "any", "")
        for n in nodes:
            for p in (n.get("inputs", []) if n["t"] == "cls" else []) + (n.get("params", []) if n["t"] == "fn" else []):
                if non_basic(p["type"]):
                    return True
            if n["t"] == "fn" and non_basic(n.get("type", "")):
                return True
        return False

    if needs_future():
        gen.header.append("from __future__ import annotations")
    for mod in sorted(imports):
        gen.header.append(f"from {mod} import {', '.join(sorted(imports[mod]))}")
    for n in nodes:
        if n["t"] == "inp":
            gen.header.append(f"{idf(n['name'])} = {lit(n['kind'], n.get('value'))}")
            gen.inp_line[n["id"]] = len(gen.header)
    if gen.header:
        gen.header.append("")

    # ------------------------------------------------------------------ tanımlar
    def annot(t: str) -> str:
        if t in PY_TYPES:
            return PY_TYPES[t]
        return "" if t in ("*", "any", "") else t

    def line_code(f: dict, l: dict) -> str:
        if l.get("k") != "b":
            return str(l.get("text") or "")
        v = idf(l.get("v") or f"v{l['id']}")
        r = l.get("ref") or {}

        def arg(pk: str) -> Optional[str]:
            return into(f"{f['id']}|b:{l['id']}:{pk}")

        meta = {"in": {}, "out": {}}
        gen.bmeta[l["id"]] = meta
        if r.get("t") == "op":
            k0, k1 = OP_PORTS[r["op"]]
            a0, a1 = arg(k0) or "None", arg(k1) or "None"
            meta["in"] = {k0: a0, k1: a1}
            meta["out"] = {"out": v}
            return f"{v} = {a0} {OPS[r['op']]} {a1}"
        t = by_id.get(r.get("id"))
        if t is None:
            return "# silinmiş öğe"
        if t["t"] == "inp":
            meta["out"] = {"v": v}
            return f"{v} = {idf(t['name'])}"
        if t["t"] == "cls":
            kw = []
            for p in t["inputs"]:
                e = arg(f"i{p['id']}")
                if e:
                    kw.append(f"{idf(p['name'])}={e}")
                    meta["in"][f"i{p['id']}"] = e
            meta["out"] = {f"o{p['id']}": f"{v}.{idf(p['name'])}" for p in t["props"]}
            return f"{v} = {cname(t)}({', '.join(kw)})"
        pre = ""
        if t.get("parent") is not None:
            pre = "self." if t.get("parent") == f.get("parent") else inst_var(by_id[t["parent"]]) + "."
        args = []
        for p in t["params"]:
            e = arg(f"p{p['id']}") or "None"
            args.append(e)
            meta["in"][f"p{p['id']}"] = e
        meta["out"] = {"ret": v}
        return f"{v} = {pre}{idf(t['name'])}({', '.join(args)})"

    def emit_body(f: dict, indent: str):
        """Fonksiyon gövdesi (iç kablo atamaları + satırlar). Boş gövdeye `pass` eklenir."""
        n0 = len(gen.defs)
        stmts = 0
        for p in (f.get("params") or []):
            ii = g.inner_input(f, p)
            if ii:
                gen.defs.append(f"{indent}{idf(p['name'])} = self.{idf(ii['name'])}")
                stmts += 1
        for idx, l in enumerate(f.get("lines") or []):
            x = line_code(f, l)
            if not x or not x.strip():
                continue
            gen.defs.append(indent + "    " * int(l.get("ind") or 0) + x)
            gen.smap[gen.defs_end] = (f["id"], l["id"])
            gen.line_src[(f["id"], l["id"])] = (idx + 1, str(l.get("text") if l.get("k") != "b" else x))
            if not x.lstrip().startswith("#"):
                stmts += 1
        if stmts == 0:
            gen.defs.append(f"{indent}pass")

    def sig(f: dict, self_arg: bool) -> str:
        ps = (["self"] if self_arg else []) + [
            idf(p["name"]) + (": " + annot(p["type"]) if annot(p["type"]) else "") for p in f["params"] if not g.inner_input(f, p)]
        ret = annot(f["type"])
        return f"def {idf(f['name'])}({', '.join(ps)})" + (f" -> {ret}" if ret else "") + ":"

    def has_def(p: dict) -> bool:
        return str(p.get("def") or "").strip() != ""

    def src_args(params: List[dict], key) -> List[str]:
        """Tanımı dosyada duran sınıfın metot çağrısı: parametreler ad vererek geçilir. Bağlanan kablosunu, bağlanmayan varsayılanını
        (yazılmaz) alır; varsayılanı da olmayan None alır (tuvalde tanımlı sınıflardaki "bağlanmayan → None" ile aynı)."""
        out = []
        for p in params:
            e = into(key(p))
            if e or not (has_def(p) or str(p.get("rdef") or "").strip()):
                out.append(f"{idf(p['name'])}={e or 'None'}")
        return out

    for c in cls_list:
        if c.get("src"):   # gövdeler yalnız dosyaya yazım için toplanır; programa ve satır haritalarına girmez
            for f in g.kids(c):
                n0, keep = len(gen.defs), dict(gen.smap)
                emit_body(f, "")
                gen.src_bodies[f["id"]] = gen.defs[n0:]
                del gen.defs[n0:]
                gen.smap = keep
                for l in f.get("lines") or []:
                    gen.line_src.pop((f["id"], l["id"]), None)
            continue
        gen.defs.append(f"class {idf(c['name'])}:")
        cls_line = gen.defs_end
        ins = [p for p in c["inputs"] if not has_def(p)] + [p for p in c["inputs"] if has_def(p)]
        sp = ", ".join(idf(p["name"]) + (": " + annot(p["type"]) if annot(p["type"]) else "") + (f" = {lit(p['type'] if p['type'] in PY_TYPES else 'text', p['def'])}" if has_def(p) else "") for p in ins)
        gen.defs.append(f"    def __init__(self{', ' + sp if sp else ''}):")
        init_line = gen.defs_end
        ini = g.init_of(c)
        ini_has = bool(ini) and any(l.get("k") == "b" or str(l.get("text") or "").strip() for l in ini["lines"])
        if not c["inputs"] and not c["props"] and not ini_has:
            gen.defs.append("        pass")
        for p in c["inputs"]:
            gen.defs.append(f"        self.{idf(p['name'])} = {idf(p['name'])}")
        for p in c["props"]:
            if not any(i["name"] == p["name"] for i in c["inputs"]):
                a = annot(p["type"])
                gen.defs.append(f"        self.{idf(p['name'])}" + (f": {a}" if a else "") + " = None")
        if ini_has:
            gen.fn_range[ini["id"]] = (gen.defs_end + 1, 0)
            emit_body(ini, "        ")
            gen.fn_range[ini["id"]] = (gen.fn_range[ini["id"]][0], gen.defs_end)
            gen.fdefs[init_line] = ini["id"]   # `__init__` gövdesi: üretilen __init__ başlığı init düğümüyle eşlenir
        for f in g.methods(c):
            gen.defs.append("")
            gen.defs.append("    " + sig(f, True))
            gen.fdefs[gen.defs_end] = f["id"]
            gen.fn_range[f["id"]] = (gen.defs_end + 1, 0)
            emit_body(f, "        ")
            gen.fn_range[f["id"]] = (gen.fn_range[f["id"]][0], gen.defs_end)
        gen.cls_range[c["id"]] = (cls_line, gen.defs_end)
        gen.defs.append("")
        gen.defs.append("")
    for f in nodes:
        if f["t"] == "fn" and by_id.get(f.get("parent")) is None:
            gen.defs.append(sig(f, False))
            gen.fdefs[gen.defs_end] = f["id"]
            gen.fn_range[f["id"]] = (gen.defs_end + 1, 0)
            emit_body(f, "    ")
            gen.fn_range[f["id"]] = (gen.fn_range[f["id"]][0], gen.defs_end)
            gen.defs.append("")
            gen.defs.append("")

    # ------------------------------------------------------------------ birimler
    touched: Set[int] = set()
    for c in conns:
        touched.add(int(c["from"].split("|")[0]))
        touched.add(int(c["to"].split("|")[0]))
    for f in nodes:
        if f["t"] == "fn" and not f.get("init") and fn_used(f) and f.get("parent") is not None:
            touched.add(f["parent"])
        if f["t"] == "fn":   # başka sınıfın metodunu çağıran blok: o sınıfın tekil örneği gerekir
            for l in f["lines"]:
                t = by_id.get((l.get("ref") or {}).get("id")) if l.get("k") == "b" else None
                if t and t["t"] == "fn" and t.get("parent") is not None and t.get("parent") != f.get("parent"):
                    touched.add(t["parent"])

    # örneği olan ve hiçbir şeye (örnek düğümleri dışında) bağlanmayan sınıfın "tekil örneği" gereksizdir: çalıştırmada üretilmez
    hidden: Set[int] = set()
    for c in cls_list:
        ids = {c["id"]} | {k["id"] for k in g.kids(c)}
        live = False
        for cn in conns:
            a, b = int(cn["from"].split("|")[0]), int(cn["to"].split("|")[0])
            if (a in ids) == (b in ids):
                continue
            other = by_id.get(b if a in ids else a)
            if other is not None and other["t"] != "inst":
                live = True
        if not live and any(n.get("cls") == c["id"] for n in inst_nodes):
            hidden.add(c["id"])

    units: Dict[str, Unit] = {}
    order: List[str] = []

    def add_unit(u: Unit):
        units[u.k] = u
        order.append(u.k)

    def attr_recs(var: str, nid: int, c: dict, registry_cls: bool) -> List[Tuple[str, str]]:
        recs = []
        for p in c["props"]:
            recs.append((f"{nid}|p:{p['id']}", f"{var}.{idf(p['name'])}" if not registry_cls else f"getattr({var}, {idf(p['name'])!r})"))
        for p in c["inputs"]:
            for h in (f"i:{p['id']}", f"n:{p['id']}") if not registry_cls else (f"i:{p['id']}",):
                recs.append((f"{nid}|{h}", f"{var}.{idf(p['name'])}" if not registry_cls else f"getattr({var}, {idf(p['name'])!r})"))
        return recs

    for c in cls_list:
        if not in_scope(c["id"]) or not (c["id"] in touched or run) or (c["id"] in hidden and c["id"] not in touched and c["id"] not in (force or set())):
            continue
        kw = []
        for p in c["inputs"]:
            e = into(f"{c['id']}|i:{p['id']}")
            if e:
                kw.append(f"{idf(p['name'])}={e}")
            elif not has_def(p) and not c.get("src"):
                kw.append(f"{idf(p['name'])}=None")
        var = inst_var(c)
        ini = g.init_of(c)
        add_unit(Unit(f"c{c['id']}", "cls", c["id"], f"{var} = {cname(c)}({', '.join(kw)})", var, [f"{c['id']}|"], [],
                      begin=ini["id"] if ini else None, recs=attr_recs(var, c["id"], c, False), objkey=c["id"], shadow=c["id"] not in touched, title=c["name"]))
    for f in nodes:
        if f["t"] != "fn" or f.get("init") or not in_scope(f["id"]):
            continue
        used = fn_used(f)
        parent = by_id.get(f.get("parent"))
        if not used and (not run or ((parent or {}).get("src") and f["id"] not in (force or set()))):   # dosyadaki sınıfın metodu: bağlıysa ya da kendi ▶'ı ile
            continue
        if parent is not None and not in_scope(parent["id"]):
            continue
        if parent is not None and f"c{parent['id']}" not in units:
            continue
        if parent is not None and parent.get("src"):
            args = src_args([p for p in f["params"] if not g.inner_input(f, p)], lambda p: f"{f['id']}|a:{p['id']}")
        else:
            args = [into(f"{f['id']}|a:{p['id']}") or "None" for p in f["params"] if not g.inner_input(f, p)]
        stmt = f"{fn_var(f)} = {(inst_var(parent) + '.') if parent else ''}{idf(f['name'])}" + ("" if is_prop(f) else f"({', '.join(args)})")
        add_unit(Unit(f"f{f['id']}", "fn", f["id"], stmt, fn_var(f), [f"{f['id']}|"], [f"c{parent['id']}"] if parent else [], begin=f["id"],
                      recs=[(f"{f['id']}|r", fn_var(f))], shadow=not used, title=f["name"]))
    for n in inst_nodes:
        c = g.inst_class(n)
        if c is None or not in_scope(n["id"]):
            continue
        reg = bool(c.get("reg") or c.get("src"))   # tanımı dosyada: yalnız bağlanan parametreler, ad vererek geçilir
        kw = []
        for p in c["inputs"]:
            e = into(f"{n['id']}|i:{p['id']}")
            if e:
                kw.append(f"{idf(p['name'])}={e}")
            elif not reg and not has_def(p):
                kw.append(f"{idf(p['name'])}=None")
        var = idf(n["name"])
        recs = attr_recs(var, n["id"], c, reg) + [(f"{n['id']}|s", var)]
        add_unit(Unit(f"i{n['id']}", "inst", n["id"], f"{var} = {cname(c)}({', '.join(kw)})", var, [f"{n['id']}|i:"], [], recs=recs, objkey=n["id"], title=n["name"]))
        for m in g.inst_methods(n, c):
            conn_in = [p for p in m["params"] if any(cn["to"] == akey(n, m, p) for cn in conns)]
            used = any(cn["from"] == f"{n['id']}|m{m['id']}" for cn in conns) or bool(conn_in)
            if not used and not (run and not m["params"] and not c.get("src")) and f"m{n['id']}_{m['id']}" not in (force or set()):   # dosyadaki sınıfın metodu yalnız bağlıysa (ya da kendi ▶'ı ile) çağrılır
                continue
            if c.get("src"):
                args = src_args(m["params"], lambda p: akey(n, m, p))
            elif reg:
                args = [idf(p["name"]) + "=" + into(akey(n, m, p)) for p in conn_in]
            else:
                args = [into(akey(n, m, p)) or "None" for p in m["params"]]
            mv = f"{var}_{idf(m['name'])}"
            recs = [(akey(n, m, p), into(akey(n, m, p)) or "None") for p in m["params"] if any(cn["to"] == akey(n, m, p) for cn in conns)]
            recs.append((f"{n['id']}|m{m['id']}", mv))
            add_unit(Unit(f"m{n['id']}_{m['id']}", "imeth", n["id"], f"{mv} = {var}.{idf(m['name'])}" + ("" if is_prop(m) else f"({', '.join(args)})"), mv, [f"{n['id']}|a{m['id']}_"], [f"i{n['id']}"], recs=recs,
                          shadow=not used, title=f"{n['name']}.{m['name']}()"))

    def unit_of(key: str) -> Optional[str]:
        nid, h = key.split("|")
        n = by_id.get(int(nid))
        if n is None or n["t"] == "inp":
            return None
        if n["t"] == "cls":
            return f"c{nid}"
        if n["t"] == "fn":
            return f"f{nid}"
        return f"m{nid}_{h[1:]}" if h[:1] == "m" else f"i{nid}"

    seen: Set[str] = set()

    def visit(k: str):
        if k in seen:
            return
        seen.add(k)
        u = units[k]
        deps = list(u.extra)
        for c in conns:
            if any(c["to"].startswith(p) for p in u.prefixes):
                d = unit_of(c["from"])
                if d:
                    deps.append(d)
        if u.kind == "fn":   # gövdesindeki bloklar başka sınıfın metodunu çağırıyorsa o sınıfın örneği önce kurulur
            for l in by_id[u.node]["lines"]:
                t = by_id.get((l.get("ref") or {}).get("id")) if l.get("k") == "b" else None
                if t and t["t"] == "fn" and t.get("parent") is not None:
                    deps.append(f"c{t['parent']}")
        u.deps = [d for d in deps if d in units]
        for d in u.deps:
            visit(d)
        gen.ordered.append(u)

    for k in order:
        visit(k)
    gen.units = [units[k] for k in order]
    return gen
