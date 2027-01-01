"""
Kodsuz kodlama arayüzünün uçları (sözleşme: docs/KODSUZ_SOZLESME.md).

Kod üretimi bu süreçte; çalıştırma ayrı süreçte (kodsuz_runner): kullanıcı kodu sonsuz döngüye girse ya da torch yüklese de sunucu etkilenmez,
zaman aşımında süreç öldürülür.
"""

import json
import os
import re
import shutil
import atexit
import queue
import subprocess
import sys
import threading
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import kodsuz_files
from .kodsuz_src import class_nodes, edit_class, src_files, sync_src, write_back
from .kodsuz_graph import DATA_DIR, DESIGN_NAME, IMAGE_EXT, OWN_MARK, ROOT, Graph, class_source, data_preview, file_preview, generate, project_data, project_file, project_tree, registry, registry_functions

DEFAULT_TIMEOUT = 20.0
MAX_TIMEOUT = 120.0
SESSION_TIMEOUT = 900.0   # oturumda tek adımın en uzun süresi (büyük veride eğitim dakikalar sürer); aşılırsa oturum süreci öldürülür

router = APIRouter(prefix="/api/kodsuz")


class Proj(BaseModel):
    root: str               # proje klasörü (mutlak yol)
    dirs: List[str] = []    # köke göre seçili klasörler; yalnız bunlar taranır ('' = kökün kendisi)


class GraphBody(BaseModel):
    nodes: List[dict]
    conns: List[dict]
    proj: Optional[Proj] = None   # yoksa: bu deponun siniflar/ klasörü


class DesignBody(GraphBody):
    nid: int
    view: dict
    ts: Optional[float] = None   # arayüzün kayıt zamanı (ms): tarayıcıdaki kopya ile sunucudakinden yenisi seçilir
    groups: List[dict] = []      # kart grupları (yalnız görsel; koda etkisi yok)


class SessionBody(BaseModel):
    root: Optional[str] = None   # son açılan proje klasörü (None: projesiz)


def home_dir() -> str:
    """Projeye ait olmayan kalıcı veri (son proje, projesiz tuval): kullanıcı klasöründe; tarayıcıya ve porta bağlı değildir."""
    d = os.environ.get("KODSUZ_HOME") or os.path.join(os.path.expanduser("~"), ".kodsuz")
    os.makedirs(d, exist_ok=True)
    return d


def _write_json(path: str, data: dict) -> None:
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def _reg(proj: Optional[Proj]) -> List[dict]:
    return registry(proj.root, proj.dirs) if proj else registry()


def _pd(proj: Optional[Proj]) -> Optional[dict]:
    return proj.model_dump() if proj else None


class RunBody(GraphBody):
    scope: Optional[List[int]] = None
    root: Optional[int] = None      # "şunu çalıştır" denen düğüm (örneği olan sınıf kartı da bu durumda çalışır)
    timeout: Optional[float] = None
    session: bool = False           # kalıcı oturumda çalıştır: nesneler istekler arasında yaşar (bkz. kodsuz_runner.Session)
    call: Optional[int] = None      # `root` bir örnek kartıysa: yalnız bu metodu çağır


class LineBody(GraphBody):
    fn: int
    line: int
    timeout: Optional[float] = None


VENV_DIRS = (".venv", "venv")   # projenin sanal ortamı için bakılan klasör adları
LIB_TIMEOUT = 90.0              # katalog: ağır kütüphanenin (torch) ilk içe aktarması uzun sürebilir
_LIB_CACHE: Dict[tuple, dict] = {}


def project_python(root: Optional[str]) -> str:
    """Kodun çalışacağı yorumlayıcı: projenin sanal ortamı varsa o (kütüphaneleri orada kurulu), yoksa sunucununki."""
    for d in VENV_DIRS if root else ():
        for rel in (("Scripts", "python.exe"), ("bin", "python")):
            py = os.path.join(root, d, *rel)
            if os.path.isfile(py):
                return py
    return sys.executable


def _lib_process(root: Optional[str], req: dict) -> dict:
    """Katalog sorgusu (server/kodsuz_lib.py), kodun çalışacağı Python'da; sonuç yorumlayıcı + sorgu başına önbelleklenir."""
    py = project_python(root)
    key = (py, json.dumps(req, sort_keys=True))
    if key not in _LIB_CACHE:
        try:
            p = subprocess.run([py, "-m", "server.kodsuz_lib"], input=json.dumps(req), capture_output=True, text=True, encoding="utf-8", cwd=ROOT, timeout=LIB_TIMEOUT)
            res = json.loads(p.stdout)
        except subprocess.TimeoutExpired:
            return {"ok": False, "msg": "Zaman aşımı: kütüphane yüklenemedi"}
        except (OSError, json.JSONDecodeError):
            return {"ok": False, "msg": "Katalog okunamadı"}
        if not res.get("ok"):
            return res
        _LIB_CACHE[key] = res
    return _LIB_CACHE[key]


def _run_process(payload: Dict[str, Any], timeout: Optional[float]) -> dict:
    t = min(float(timeout or DEFAULT_TIMEOUT), MAX_TIMEOUT)
    try:
        p = subprocess.run([project_python((payload.get("proj") or {}).get("root")), "-m", "server.kodsuz_runner"], input=json.dumps(payload), capture_output=True, text=True,
                           encoding="utf-8", cwd=ROOT, timeout=t)
    except subprocess.TimeoutExpired:
        return {"ok": False, "msg": f"Zaman aşımı ({t:g} sn): kod çok uzun sürdü ya da sonsuz döngüde"}
    if p.returncode != 0 or not p.stdout.strip():
        return {"ok": False, "msg": "Çalıştırıcı çöktü: " + (p.stderr.strip().splitlines() or ["çıktı yok"])[-1]}
    try:
        return json.loads(p.stdout)
    except json.JSONDecodeError:
        return {"ok": False, "msg": "Çalıştırıcı geçersiz çıktı verdi"}


@router.get("/registry")
def get_registry(root: Optional[str] = None, dirs: Optional[str] = None):
    """`root` verilirse o projenin seçili klasörleri (`dirs`: JSON liste)."""
    if root and not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root, "classes": [], "functions": []}
    args = (root, json.loads(dirs or "[]")) if root else ()
    return {"classes": registry(*args), "functions": registry_functions(*args)}


@router.get("/source")
def get_source(name: str, root: Optional[str] = None, dirs: Optional[str] = None):
    """Hazır sınıfın kaynak kodu (kart seçilince kod panelinde gösterilir)."""
    if root and not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root}
    src = class_source(name, *((root, json.loads(dirs or "[]")) if root else ()))
    return {"ok": True, **src} if src else {"ok": False, "msg": "Sınıf bulunamadı: " + name}


@router.get("/class/nodes")
def get_class_nodes(name: str, root: Optional[str] = None, dirs: Optional[str] = None):
    """Hazır sınıfın tuval biçimi: sınıf kartı + metot kartları (bkz. kodsuz_src.class_nodes)."""
    if root and not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root}
    r = class_nodes(name, *((root, json.loads(dirs or "[]")) if root else ()))
    return {"ok": True, **r} if r else {"ok": False, "msg": "Sınıf bulunamadı: " + name}


class ClassEditBody(BaseModel):
    name: str                     # hazır sınıfın adı
    op: dict                      # bkz. kodsuz_src.edit_class
    proj: Optional[Proj] = None   # yoksa: bu deponun siniflar/ klasörü


@router.post("/class/edit")
def post_class_edit(body: ClassEditBody):
    """Hazır sınıfın kaynak dosyasını yerinde düzenle (parça kodu ya da sınıf içinde ad değişimi)."""
    if body.proj and not os.path.isdir(body.proj.root):
        return {"ok": False, "msg": "Klasör yok: " + body.proj.root}
    return edit_class(body.name, body.op, *((body.proj.root, body.proj.dirs) if body.proj else ()))


@router.get("/tree")
def get_tree(root: str):
    if not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root}
    return {"ok": True, "dirs": project_tree(root), "default_dirs": default_dirs(root)}


@router.get("/data")
def get_data(root: str):
    """Projenin veri klasöründeki dosyalar (sol panelde listelenir)."""
    if not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root}
    return {"ok": True, "dir": DATA_DIR, "files": project_data(root)}


@router.get("/data/preview")
def get_data_preview(root: str, path: str):
    """Veri dosyasının başı (kod panelinde gösterilir)."""
    r = data_preview(root, path)
    return {"ok": True, **r} if r else {"ok": False, "msg": "Veri dosyası yok: " + path}


@router.get("/file/preview")
def get_file_preview(root: str, path: str):
    """Proje içindeki dosyanın önizlemesi (görüntüleyici kartı: değeri dosya yolu olan çıktı)."""
    r = file_preview(root, path)
    return {"ok": True, **r} if r else {"ok": False, "msg": "Projede böyle bir dosya yok: " + path}


@router.get("/file/raw")
def get_file_raw(root: str, path: str):
    """Proje içindeki resim dosyasının kendisi (görüntüleyici kartı)."""
    full = project_file(root, path)
    if not full or os.path.splitext(full)[1].lower() not in IMAGE_EXT:
        raise HTTPException(404)
    return FileResponse(full)


@router.get("/libs")
def get_libs(root: Optional[str] = None):
    """Kodun çalışacağı ortamda kurulu kütüphane adları."""
    py = project_python(root)
    return {**_lib_process(root, {"mode": "libs"}), "python": py, "own_python": py != sys.executable}   # own_python: projenin kendi sanal ortamı bulundu


@router.get("/lib")
def get_lib(module: str, root: Optional[str] = None):
    """Bir modülün (ör. numpy, torch.nn) fonksiyon ve sınıfları: [{name, kind, params, sig, doc}]."""
    if not all(x.isidentifier() for x in module.split(".")):
        return {"ok": False, "msg": "Geçersiz modül adı"}
    return _lib_process(root, {"mode": "lib", "module": module})


def default_dirs(root: str) -> List[str]:
    """Projenin ilk açılışında seçili gelen klasörler: üst düzey Python klasörleri (bu uygulamanın kendi klasörü hariç).
    Asıl kod onlardadır; sınıfları ve fonksiyonları sol panelde hazır durur."""
    app = os.path.abspath(ROOT)
    return [d["dir"] for d in project_tree(root)
            if d["dir"] and "/" not in d["dir"] and d["files"] and os.path.abspath(os.path.join(root, d["dir"])) != app]


def default_project() -> dict:
    """Hiç proje seçilmemişken açılan proje: uygulamanın içinde durduğu depo."""
    root = os.path.dirname(ROOT)
    return {"root": root, "dirs": default_dirs(root)}


@router.get("/session")
def get_session():
    """Son açılan proje (klasör hâlâ duruyorsa). Hiç seçim yapılmamışsa varsayılan proje; kullanıcı projeyi kapattıysa (root=null kaydı) projesiz."""
    try:
        with open(os.path.join(home_dir(), "session.json"), encoding="utf-8") as f:
            root = json.load(f).get("root")
    except (OSError, json.JSONDecodeError):
        return default_project()
    return {"root": root if isinstance(root, str) and os.path.isdir(root) else None}


@router.put("/session")
def put_session(body: SessionBody):
    try:
        _write_json(os.path.join(home_dir(), "session.json"), {"root": body.root})
    except OSError as e:
        return {"ok": False, "msg": "Yazılamadı: " + str(e)}
    return {"ok": True}


@router.get("/design")
def get_design(root: Optional[str] = None):
    """Kaydedilmiş tuval (yoksa design=null): projede <kök>/<ad>.json, projesizken kullanıcı klasöründe."""
    try:
        with open(os.path.join(root or home_dir(), DESIGN_NAME + ".json"), encoding="utf-8") as f:
            return {"design": json.load(f)}
    except (OSError, json.JSONDecodeError):
        return {"design": None}


@router.put("/design")
def put_design(body: DesignBody):
    """Tuvali kaydeder. Projede: <ad>.json (grafik, seçili klasörler, yazılan dosyalar) + kartların hedef dosyaları (bkz. kodsuz_files).
    Projesizken yalnız grafik, kullanıcı klasörüne (kod dosyası yazılmaz)."""
    data = {"nodes": body.nodes, "conns": body.conns, "nid": body.nid, "view": body.view, "ts": body.ts, "groups": body.groups}
    if not body.proj:
        try:
            _write_json(os.path.join(home_dir(), DESIGN_NAME + ".json"), data)
        except OSError as e:
            return {"ok": False, "msg": "Yazılamadı: " + str(e)}
        return {"ok": True, "files": {}, "warnings": []}
    if not os.path.isdir(body.proj.root):
        return {"ok": False, "msg": "Proje klasörü yok"}
    root = body.proj.root
    jpath = os.path.join(root, DESIGN_NAME + ".json")
    try:
        with open(jpath, encoding="utf-8") as f:
            prev = json.load(f).get("files") or []
    except (OSError, json.JSONDecodeError):
        prev = []
    g = Graph(body.nodes, body.conns, _reg(body.proj))
    gen = generate(g, None, run=False)
    p = kodsuz_files.plan(root, g, gen, prev)
    files = sorted(set(prev) | set(p.files))   # boşaltılanlar da listede kalır: sonraki kayıtta yeniden izlenir
    try:
        kodsuz_files.write(root, p)
        _write_json(jpath, {**data, "dirs": body.proj.dirs, "files": files})
        warns = write_back(g, gen, root, body.proj.dirs)   # tuvalde açılmış hazır sınıflar: değişen metotlar kendi dosyalarına
        sync = sync_src(g, gen, root, body.proj.dirs)   # dosya tuval dışında değişmişse kartlar ona göre yenilenir
    except OSError as e:
        return {"ok": False, "msg": "Yazılamadı: " + str(e)}
    return {"ok": True, "files": p.modes, "warnings": p.warnings + warns, "sync": sync}


class FsBody(BaseModel):
    root: str
    path: str                 # köke göre yol
    kind: str = "file"        # 'file' (.py yoksa eklenir) | 'dir' (paket klasörü)
    to: Optional[str] = None  # yeniden adlandırmada yeni yol


def _fs_parts(path: str, is_file: bool) -> Optional[List[str]]:
    """Kullanıcının yazdığı yol -> modül adlarından oluşan parçalar: boşluk/tire gibi karakterler alt çizgi olur, dosyaya `.py` eklenir.
    Modül adı olamayan (rakamla başlayan, boş, `_` ile başlayan) parça varsa None."""
    parts = [re.sub(r"\W", "_", x.strip()) for x in path.replace("\\", "/").split("/") if x.strip()]
    if is_file and parts and parts[-1].endswith("_py") and path.strip().endswith(".py"):
        parts[-1] = parts[-1][:-3]   # yazılan `.py` uzantısı
    if not parts or not all(x.isidentifier() and not x.startswith("_") for x in parts):
        return None
    return parts[:-1] + [parts[-1] + ".py"] if is_file else parts


BAD_NAME = "Ad harf ya da alt çizgiyle başlamalı (rakamla başlayamaz)"


@router.post("/fs")
def post_fs(body: FsBody):
    """Ağaçtan yeni modül: tuvalin dosyası (OWN_MARK ile) ya da paket klasörü (`__init__.py` ile). Var olanı değiştirmez."""
    if not os.path.isdir(body.root):
        return {"ok": False, "msg": "Proje klasörü yok"}
    is_file = body.kind != "dir"
    parts = _fs_parts(body.path, is_file)
    if parts is None:
        return {"ok": False, "msg": BAD_NAME}
    target = os.path.join(body.root, *parts)
    if os.path.exists(target):
        return {"ok": False, "msg": "Zaten var: " + "/".join(parts)}
    try:
        cur = body.root
        for x in (parts[:-1] if is_file else parts):   # yol üstündeki her yeni klasör paket olur
            cur = os.path.join(cur, x)
            if not os.path.isdir(cur):
                os.mkdir(cur)
                open(os.path.join(cur, "__init__.py"), "a", encoding="utf-8").close()
        if is_file:
            with open(target, "w", encoding="utf-8", newline="\n") as f:
                f.write(OWN_MARK + "\n")
    except OSError as e:
        return {"ok": False, "msg": "Oluşturulamadı: " + str(e)}
    return {"ok": True, "path": "/".join(parts)}


def _own_file(root: str, path: str) -> Optional[str]:
    """Köke göre yol tuvalin ürettiği bir dosyaysa tam yolu; değilse None (elle yazılmış dosyaya bu uçlar dokunmaz)."""
    rel = kodsuz_files.norm_file(path)
    full = os.path.join(root, rel) if rel else None
    return full if full and os.path.isfile(full) and kodsuz_files._read(full) is not None and kodsuz_files._read(full).startswith(OWN_MARK) else None


@router.post("/fs/rename")
def post_fs_rename(body: FsBody):
    """Tuvalin ürettiği dosyayı yeniden adlandırır/taşır (elle yazılmış dosyaya dokunmaz). Kartların `file` alanını arayüz günceller."""
    src = _own_file(body.root, body.path)
    if src is None:
        return {"ok": False, "msg": "Yalnız tuvalin ürettiği dosya yeniden adlandırılır"}
    parts = _fs_parts(body.to or "", True)
    if parts is None:
        return {"ok": False, "msg": BAD_NAME}
    dst = os.path.join(body.root, *parts)
    if os.path.exists(dst):
        return {"ok": False, "msg": "Zaten var: " + "/".join(parts)}
    try:
        cur = body.root
        for x in parts[:-1]:
            cur = os.path.join(cur, x)
            if not os.path.isdir(cur):
                os.mkdir(cur)
                open(os.path.join(cur, "__init__.py"), "a", encoding="utf-8").close()
        os.rename(src, dst)
    except OSError as e:
        return {"ok": False, "msg": "Yeniden adlandırılamadı: " + str(e)}
    return {"ok": True, "path": "/".join(parts)}


@router.post("/fs/delete")
def post_fs_delete(body: FsBody):
    """Yalnız boş olanı siler: tuvalin ürettiği ve içinde kod kalmamış dosya ya da içinde modül olmayan paket klasörü."""
    if body.kind == "dir":
        parts = _fs_parts(body.path, False)
        full = os.path.join(body.root, *parts) if parts else None
        if not full or not os.path.isdir(full):
            return {"ok": False, "msg": "Klasör yok"}
        rest = [x for x in os.listdir(full) if x != "__pycache__"]
        init = os.path.join(full, "__init__.py")
        if rest not in ([], ["__init__.py"]) or (rest and os.path.getsize(init) > 0):
            return {"ok": False, "msg": "Klasör boş değil"}
        try:
            shutil.rmtree(full)   # yalnız boş __init__.py ve __pycache__ içeriyor
        except OSError as e:
            return {"ok": False, "msg": "Silinemedi: " + str(e)}
        return {"ok": True}
    full = _own_file(body.root, body.path)
    if full is None:
        return {"ok": False, "msg": "Yalnız tuvalin ürettiği dosya silinir"}
    if kodsuz_files._read(full).strip() != OWN_MARK:
        return {"ok": False, "msg": "Dosyada kart var: önce kartları başka dosyaya taşı"}
    try:
        os.remove(full)
    except OSError as e:
        return {"ok": False, "msg": "Silinemedi: " + str(e)}
    return {"ok": True}


@router.post("/code")
def get_code(body: GraphBody):
    g = Graph(body.nodes, body.conns, _reg(body.proj))
    gen = generate(g, None, run=False)
    res: Dict[str, Any] = {"code": gen.display(), "map": gen.node_lines()}   # map: düğüm kimliği -> [[ilk, son]] (1 tabanlı kod satırları)
    if body.proj and os.path.isdir(body.proj.root):   # proje: her dosyanın yazılacak tam metni ve kendi satır haritası
        p = kodsuz_files.plan(body.proj.root, g, gen)
        res["files"] = {rel: {"code": p.files[rel], "map": p.maps.get(rel, {})} for rel in sorted(p.files)}
        res["files"].update(src_files(g, body.proj.root, body.proj.dirs))   # tuvalde açılmış hazır sınıfların kendi dosyaları
    return res


class _Kernel:
    """Bir projenin oturum süreci (`python -m server.kodsuz_runner --kernel`): satır başına bir istek / bir yanıt."""

    def __init__(self, root: Optional[str]):
        self.p = subprocess.Popen([project_python(root), "-m", "server.kodsuz_runner", "--kernel"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, encoding="utf-8", cwd=ROOT, bufsize=1)
        self.q: "queue.Queue[Optional[str]]" = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self) -> None:
        from .kodsuz_runner import KERNEL_MARK
        for line in self.p.stdout:
            if line.startswith(KERNEL_MARK):
                self.q.put(line[len(KERNEL_MARK):])
        self.q.put(None)   # süreç bitti

    def ask(self, payload: dict, timeout: float) -> Any:
        """Yanıt (dict); zaman aşımında 'timeout', süreç öldüyse None."""
        try:
            self.p.stdin.write(json.dumps(payload) + "\n")
            self.p.stdin.flush()
            line = self.q.get(timeout=timeout)
        except queue.Empty:
            return "timeout"
        except OSError:
            return None
        return json.loads(line) if line else None

    def kill(self) -> None:
        try:
            self.p.kill()
        except OSError:
            pass


_kernels: Dict[str, _Kernel] = {}
_klock = threading.Lock()   # oturum durumu paylaşılır: aynı anda tek çalıştırma
atexit.register(lambda: [k.kill() for k in _kernels.values()])


def _kernel_drop(key: str) -> None:
    k = _kernels.pop(key, None)
    if k:
        k.kill()


def _kernel_run(payload: Dict[str, Any], timeout: Optional[float]) -> dict:
    """Projenin oturumunda çalıştır. Tümünü çalıştırma (kök yok) oturumu baştan başlatır; kod değiştiyse çalıştırıcı `restart` der ve
    istek yeni süreçte yinelenir (yanıtta session.restarted = neden)."""
    t = min(float(timeout or SESSION_TIMEOUT), SESSION_TIMEOUT)
    key = (payload.get("proj") or {}).get("root") or ""
    with _klock:
        if payload.get("root") is None:
            _kernel_drop(key)
        for attempt in range(2):
            k = _kernels.get(key)
            if k is None or k.p.poll() is not None:
                k = _kernels[key] = _Kernel(key or None)
            res = k.ask(payload, t)
            if not isinstance(res, dict):
                _kernel_drop(key)
                return {"ok": False, "msg": f"Zaman aşımı ({t:g} sn): oturum sıfırlandı" if res == "timeout" else "Oturum süreci çöktü: oturum sıfırlandı"}
            if res.get("restart") and attempt == 0:
                _kernel_drop(key)
                payload = {**payload, "fresh": res["restart"]}
                continue
            return res
    return {"ok": False, "msg": "Oturum başlatılamadı"}


@router.post("/run")
def run(body: RunBody):
    payload = {"mode": "run", "nodes": body.nodes, "conns": body.conns, "scope": body.scope, "root": body.root, "call": body.call, "proj": _pd(body.proj)}
    return _kernel_run(payload, body.timeout) if body.session else _run_process(payload, body.timeout)


class KernelBody(BaseModel):
    root: Optional[str] = None   # proje klasörü (None: projesiz oturum)


@router.post("/kernel/reset")
def kernel_reset(body: KernelBody):
    """Projenin oturumunu kapat: bellekteki nesneler gider, sonraki çalıştırma temiz süreçte başlar."""
    with _klock:
        _kernel_drop(body.root or "")
    return {"ok": True}


@router.post("/line")
def run_line(body: LineBody):
    return _run_process({"mode": "line", "nodes": body.nodes, "conns": body.conns, "scope": None, "fn": body.fn, "line": body.line, "proj": _pd(body.proj)}, body.timeout)
