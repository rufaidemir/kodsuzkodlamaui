"""
Kodsuz kodlama arayüzünün uçları (sözleşme: docs/KODSUZ_SOZLESME.md).

Kod üretimi bu süreçte; çalıştırma ayrı süreçte (kodsuz_runner): kullanıcı kodu sonsuz döngüye girse ya da torch yüklese de sunucu etkilenmez,
zaman aşımında süreç öldürülür.
"""

import json
import os
import subprocess
import sys
from typing import Any, Dict, List, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from .kodsuz_graph import DESIGN_NAME, ROOT, Graph, generate, project_tree, registry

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


def _run_process(payload: Dict[str, Any], timeout: Optional[float]) -> dict:
    t = min(float(timeout or DEFAULT_TIMEOUT), MAX_TIMEOUT)
    try:
        p = subprocess.run([sys.executable, "-m", "server.kodsuz_runner"], input=json.dumps(payload), capture_output=True, text=True,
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
    """Tuvali projeye yazar: <ad>.json (grafik + seçili klasörler) ve <ad>.py (üretilen kod). Başka dosyaya dokunmaz."""
    if not body.proj or not os.path.isdir(body.proj.root):
        return {"ok": False, "msg": "Proje klasörü yok"}
    base = os.path.join(body.proj.root, DESIGN_NAME)
    code = generate(Graph(body.nodes, body.conns, _reg(body.proj)), None, run=False).display()
    try:
        for ext, text in ((".json", json.dumps({"nodes": body.nodes, "conns": body.conns, "nid": body.nid, "view": body.view, "dirs": body.proj.dirs}, ensure_ascii=False, indent=1)), (".py", code)):
            with open(base + ext + ".tmp", "w", encoding="utf-8") as f:
                f.write(text)
            os.replace(base + ext + ".tmp", base + ext)
    except OSError as e:
        return {"ok": False, "msg": "Yazılamadı: " + str(e)}
    return {"ok": True}


@router.post("/code")
def get_code(body: GraphBody):
    g = Graph(body.nodes, body.conns, _reg(body.proj))
    return {"code": generate(g, None, run=False).display()}


@router.post("/run")
def run(body: RunBody):
    return _run_process({"mode": "run", "nodes": body.nodes, "conns": body.conns, "scope": body.scope, "root": body.root, "proj": _pd(body.proj)}, body.timeout)


@router.post("/line")
def run_line(body: LineBody):
    return _run_process({"mode": "line", "nodes": body.nodes, "conns": body.conns, "scope": None, "fn": body.fn, "line": body.line, "proj": _pd(body.proj)}, body.timeout)
