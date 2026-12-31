"""
Kodsuz kodlama arayüzünün uçları (sözleşme: docs/KODSUZ_SOZLESME.md).

Kod üretimi bu süreçte; çalıştırma ayrı süreçte (kodsuz_runner): kullanıcı kodu sonsuz döngüye girse ya da torch yüklese de sunucu etkilenmez,
zaman aşımında süreç öldürülür.
"""

import json
import os
import re
import shutil
import subprocess
import sys
from typing import Any, Dict, List, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from . import kodsuz_files
from .kodsuz_graph import DESIGN_NAME, OWN_MARK, ROOT, Graph, generate, project_tree, registry

DEFAULT_TIMEOUT = 20.0
MAX_TIMEOUT = 120.0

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


def _reg(proj: Optional[Proj]) -> List[dict]:
    return registry(proj.root, proj.dirs) if proj else registry()


def _pd(proj: Optional[Proj]) -> Optional[dict]:
    return proj.model_dump() if proj else None


class RunBody(GraphBody):
    scope: Optional[List[int]] = None
    root: Optional[int] = None      # "şunu çalıştır" denen düğüm (örneği olan sınıf kartı da bu durumda çalışır)
    timeout: Optional[float] = None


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
        return {"ok": False, "msg": "Klasör yok: " + root, "classes": []}
    return {"classes": registry(root, json.loads(dirs or "[]")) if root else registry()}


@router.get("/tree")
def get_tree(root: str):
    if not os.path.isdir(root):
        return {"ok": False, "msg": "Klasör yok: " + root}
    return {"ok": True, "dirs": project_tree(root)}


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


@router.get("/design")
def get_design(root: str):
    """Projeye kaydedilmiş tuval (yoksa design=null)."""
    try:
        with open(os.path.join(root, DESIGN_NAME + ".json"), encoding="utf-8") as f:
            return {"design": json.load(f)}
    except (OSError, json.JSONDecodeError):
        return {"design": None}


@router.put("/design")
def put_design(body: DesignBody):
    """Tuvali projeye yazar: <ad>.json (grafik, seçili klasörler, yazılan dosyalar) ve kartların hedef dosyaları (bkz. kodsuz_files)."""
    if not body.proj or not os.path.isdir(body.proj.root):
        return {"ok": False, "msg": "Proje klasörü yok"}
    root = body.proj.root
    jpath = os.path.join(root, DESIGN_NAME + ".json")
    try:
        with open(jpath, encoding="utf-8") as f:
            prev = json.load(f).get("files") or []
    except (OSError, json.JSONDecodeError):
        prev = []
    g = Graph(body.nodes, body.conns, _reg(body.proj))
    p = kodsuz_files.plan(root, g, generate(g, None, run=False), prev)
    files = sorted(set(prev) | set(p.files))   # boşaltılanlar da listede kalır: sonraki kayıtta yeniden izlenir
    try:
        kodsuz_files.write(root, p)
        with open(jpath + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"nodes": body.nodes, "conns": body.conns, "nid": body.nid, "view": body.view, "dirs": body.proj.dirs, "files": files}, f, ensure_ascii=False, indent=1)
        os.replace(jpath + ".tmp", jpath)
    except OSError as e:
        return {"ok": False, "msg": "Yazılamadı: " + str(e)}
    return {"ok": True, "files": p.modes, "warnings": p.warnings}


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
    return res


@router.post("/run")
def run(body: RunBody):
    return _run_process({"mode": "run", "nodes": body.nodes, "conns": body.conns, "scope": body.scope, "root": body.root, "proj": _pd(body.proj)}, body.timeout)


@router.post("/line")
def run_line(body: LineBody):
    return _run_process({"mode": "line", "nodes": body.nodes, "conns": body.conns, "scope": None, "fn": body.fn, "line": body.line, "proj": _pd(body.proj)}, body.timeout)
