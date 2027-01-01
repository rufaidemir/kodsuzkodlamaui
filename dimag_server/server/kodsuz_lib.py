"""
Kütüphane kataloğu: seçilen Python ortamında kurulu kütüphaneleri ve bir modülün çağrılabilir öğelerini (fonksiyon/sınıf) listeler.

Ayrı süreçte, kodun çalışacağı Python ile koşar (python -m server.kodsuz_lib): torch gibi ağır içe aktarmalar sunucuyu etkilemez ve
katalog, kodun gerçekten çalışacağı ortamı yansıtır. Yalnız standart kütüphaneyi kullanır (proje ortamında fastapi olmayabilir).
Girdi (stdin, JSON): {"mode": "libs"} | {"mode": "lib", "module": "numpy"}; çıktı (stdout, JSON).
"""

import contextlib
import importlib
import inspect
import io
import json
import re
import sys
from typing import List, Optional

DOC_MAX = 160   # ipucunda gösterilen açıklamanın uzunluğu


def installed() -> List[str]:
    """Ortamda kurulu dağıtımların en üst düzey modül adları (içe aktarmadan): dosya listesindeki paket klasörleri ve tek dosyalı modüller."""
    import importlib.metadata as md
    names = set()
    for d in md.distributions():
        names.update((d.read_text("top_level.txt") or "").split())
        for f in d.files or []:   # top_level.txt yeni paketlerde yok
            if len(f.parts) == 2 and f.parts[1] == "__init__.py":
                names.add(f.parts[0])
            elif len(f.parts) == 1 and f.suffix == ".py":
                names.add(f.stem)
    return sorted((n for n in names if n.isidentifier() and not n.startswith("_")), key=str.lower)


def _split_args(text: str) -> List[str]:
    """`a, b=(1, 2), *, c=None` -> ['a', 'b=(1, 2)', '*', 'c=None'] (parantez içindeki virgüller bölmez)."""
    out, cur, depth = [], "", 0
    for ch in text:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur.strip())
    return out


def _doc_sig(name: str, doc: str) -> Optional[str]:
    """İmzası okunamayan yerleşiklerde (numpy, torch) belgenin başındaki `ad(...)` imzası; birkaç satıra yayılmış olabilir."""
    m = re.match(r"\s*(?:[\w.]+\.)?" + re.escape(name) + r"\(", doc or "")
    if not m:
        return None
    depth = 1
    for i in range(m.end(), len(doc)):
        depth += doc[i] in "([{"
        depth -= doc[i] in ")]}"
        if depth == 0:
            return " ".join(doc[m.end():i].split())
    return None


def _required(args: List[str]) -> List[str]:
    """Varsayılanı olmayan konumsal parametre adları (kartın giriş tutamaçları); `*args`, `/`, `*` ve varsayılanlılar atlanır."""
    out = []
    for a in args:
        if "=" in a:
            continue
        a = a.split(":")[0].strip()
        if not a.isidentifier() or a in ("self", "cls"):   # '/', '*', '*args', '**kw', '...' tanımlayıcı değildir
            continue
        out.append(a)
    return out


def describe(module: str) -> List[dict]:
    """Modülün genel fonksiyon ve sınıfları: [{name, kind:'fn'|'cls', params:[zorunlu adlar], sig, doc}]."""
    with contextlib.redirect_stdout(io.StringIO()):   # içe aktarma sırasında yazılanlar JSON çıktısını bozmasın
        mod = importlib.import_module(module)
    items = []
    for name in sorted({str(x) for x in (getattr(mod, "__all__", None) or dir(mod))}, key=str.lower):
        if name.startswith("_"):
            continue
        try:
            obj = getattr(mod, name)
        except Exception:
            continue
        if not callable(obj) or inspect.ismodule(obj):
            continue
        doc = ""
        with contextlib.suppress(Exception):
            doc = inspect.getdoc(obj) or ""
        sig = None
        with contextlib.suppress(Exception):
            sig = str(inspect.signature(obj).replace(return_annotation=inspect.Signature.empty))[1:-1]
        if sig is None:
            sig = _doc_sig(name, doc)
        paras = [x for x in doc.split("\n\n") if x.strip()]
        if len(paras) > 1 and _doc_sig(name, paras[0]) is not None:   # ilk paragraf imzaysa açıklama ikincidedir
            paras = paras[1:]
        items.append({"name": name, "kind": "cls" if inspect.isclass(obj) else "fn", "params": _required(_split_args(sig or "")),
                      "sig": f"{name}({sig if sig is not None else '...'})", "doc": " ".join(paras[0].split())[:DOC_MAX] if paras else ""})
    return items


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    req = json.loads(sys.stdin.read())
    try:
        res = {"ok": True, "libs": installed()} if req.get("mode") == "libs" else {"ok": True, "items": describe(req["module"])}
    except BaseException as e:
        res = {"ok": False, "msg": f"{type(e).__name__}: {e}"}
    sys.stdout.write(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
