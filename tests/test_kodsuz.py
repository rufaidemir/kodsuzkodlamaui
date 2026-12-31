"""Kodsuz kodlama sunucusu: kod üretimi, gerçek Python ile çalıştırma, satır modu, hazır sınıf kaydı (docs/KODSUZ_SOZLESME.md)."""

import copy

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.kodsuz_graph import Graph, generate, registry
from server.kodsuz_runner import run_payload


def P(id, name, type, **kw):
    return {"id": id, "name": name, "type": type, **kw}


def F(id, parent, name, type, params, lines):
    ls = [({"id": id * 10 + i, "text": x} if isinstance(x, str) else {"id": id * 10 + i, **x}) for i, x in enumerate(lines)]
    node = {"id": id, "t": "fn", "x": 8, "y": 8, "name": name, "type": type, "params": params, "lines": ls}
    if parent is not None:
        node["parent"] = parent
    return node


def I(id, kind, name, value):
    return {"id": id, "t": "inp", "kind": kind, "x": 20, "y": 20, "name": name, "value": value}


def C(i, a, b):
    return {"id": i, "from": a, "to": b}


def siparis():
    """Üç ilişkili sınıf: Urun (iki örnek, __init__ gövdeli), Sepet, Fatura — arayüzdeki Test tahtasıyla aynı."""
    nodes = [
        {"id": 1, "t": "cls", "x": 0, "y": 0, "name": "Urun", "inputs": [P(11, "ad", "text"), P(12, "fiyat", "float"), P(13, "adet", "int", **{"def": "1"})],
         "props": [P(14, "ad", "text"), P(15, "fiyat", "float"), P(16, "adet", "int"), P(17, "vergili", "float")]},
        {"id": 10, "t": "fn", "init": True, "parent": 1, "x": 8, "y": 8, "name": "__init__", "type": "text", "params": [],
         "lines": [{"id": 100, "text": "self.vergili = self.fiyat * 1.2"}, {"id": 101, "text": "if self.adet > 2:"}, {"id": 102, "text": "self.vergili = self.vergili * 0.9", "ind": 1}]},
        F(2, 1, "tutar", "float", [], ["return self.fiyat * self.adet"]),
        F(3, 1, "etiket", "text", [], ['return f"{self.ad.upper()} x{self.adet}"']),
        {"id": 4, "t": "cls", "x": 0, "y": 0, "name": "Sepet", "inputs": [P(41, "sahip", "text"), P(42, "indirim", "float", **{"def": "0.1"})], "props": [P(43, "sahip", "text"), P(44, "indirim", "float")]},
        F(5, 4, "toplam", "float", [P(51, "a", "float"), P(52, "b", "float"), P(53, "c", "float")], ["ara = a + b + c", "return ara - ara * self.indirim"]),
        F(6, 4, "ozet", "text", [P(61, "t", "float")], ['return f"{self.sahip}: {t:.2f} TL"']),
        {"id": 7, "t": "cls", "x": 0, "y": 0, "name": "Fatura", "inputs": [P(71, "no", "int"), P(72, "kdv", "float", **{"def": "0.2"})], "props": [P(73, "no", "int"), P(74, "kdv", "float")]},
        F(8, 7, "genel", "float", [P(81, "t", "float")], ["return t * (1 + self.kdv)"]),
        F(9, 7, "baslik", "text", [], ['return "FATURA #" + str(self.no)']),
        {"id": 20, "t": "inst", "cls": 1, "x": 0, "y": 0, "name": "kalem"}, {"id": 21, "t": "inst", "cls": 1, "x": 0, "y": 0, "name": "defter"},
        I(101, "text", "kalem_adi", "Kalem"), I(102, "float", "kalem_fiyat", "12.5"), I(103, "int", "kalem_adet", "3"),
        I(107, "text", "defter_adi", "Defter"), I(108, "float", "defter_fiyat", "8.0"), I(109, "int", "defter_adet", "2"),
        I(104, "float", "kargo", "15.0"), I(105, "text", "musteri", "Ayşe"), I(106, "int", "fatura_no", "1042"),
    ]
    conns = [C(201, "101|o", "20|i:11"), C(202, "102|o", "20|i:12"), C(203, "103|o", "20|i:13"), C(210, "107|o", "21|i:11"), C(211, "108|o", "21|i:12"), C(212, "109|o", "21|i:13"),
             C(204, "105|o", "4|i:41"), C(205, "106|o", "7|i:71"), C(206, "20|m2", "5|a:51"), C(213, "21|m2", "5|a:52"), C(207, "104|o", "5|a:53"), C(208, "5|r", "6|a:61"), C(209, "5|r", "8|a:81")]
    return {"nodes": nodes, "conns": conns}


def run(g, **kw):
    return run_payload({"mode": "run", "nodes": g["nodes"], "conns": g["conns"], "scope": None, **kw})


def test_kod_gercek_python_ile_calisir_ve_degerler_eslesir():
    g = siparis()
    code = generate(Graph(g["nodes"], g["conns"]), None, run=False).display()
    ns = {}
    exec(code, ns)   # gösterilen kod gerçekten çalışan programdır
    r = run(g)
    assert r["ok"] and r["errs"] == []
    v = r["values"]
    assert v["20|m2"] == ns["kalem_tutar"] == 37.5
    assert v["5|r"] == ns["sepet_toplam"]
    assert v["8|r"] == ns["fatura_genel"]
    assert v["6|r"] == ns["sepet_ozet"]
    assert v["20|p:17"] == ns["kalem"].vergili == 13.5          # __init__ gövdesi + if/girinti
    assert v["21|p:17"] == pytest.approx(9.6)
    assert v["20|s"]["$o"] == "Urun" and v["20|s"]["a"]["ad"] == "Kalem"
    assert v["5|b:50:out"] == 68.5                                # düz satırın atama çıktısı
    assert r["fns"]["5"]["lines"]["50"] == {"k": "a", "name": "ara", "val": 68.5}
    assert v["5|a:53"] == {"$f": "15.0"}                          # tamsayı değerli ondalık ayrı kodlanır


def test_ornegi_olan_bagsiz_sinifin_tekil_ornegi_hata_uretmez():
    r = run(siparis())
    assert not any(e["node"] in (1, 2, 3, 10) for e in r["errs"])


def test_hata_satiri_ve_none_ile_devam():
    g = siparis()
    nodes = copy.deepcopy(g["nodes"])
    next(n for n in nodes if n["id"] == 5)["lines"] = [{"id": 50, "text": 'ara = a + "x"'}, {"id": 51, "text": "return ara"}]
    r = run({"nodes": nodes, "conns": g["conns"]})
    f5 = r["fns"]["5"]
    assert f5["err"]["line"] == 1 and "TypeError" in f5["err"]["msg"]
    assert f5["lines"]["50"]["k"] == "e"
    assert r["values"]["5|r"] is None                              # başarısız çalışma → None, akış sürer
    assert any(e["node"] == 5 and "satır 1" in e["title"] for e in r["errs"])


def test_satir_modu_hata_ve_return_yok_sayilir():
    g = siparis()
    assert run_payload({"mode": "line", "nodes": g["nodes"], "conns": g["conns"], "fn": 5, "line": 1}) == {"ok": True, "val": pytest.approx(61.65)}
    nodes = copy.deepcopy(g["nodes"])
    next(n for n in nodes if n["id"] == 5)["lines"] = [{"id": 50, "text": 'ara = a + "x"'}, {"id": 51, "text": "return a"}]
    assert run_payload({"mode": "line", "nodes": nodes, "conns": g["conns"], "fn": 5, "line": 1})["val"] == 37.5   # önceki satırdaki hata yutulur
    r = run_payload({"mode": "line", "nodes": nodes, "conns": g["conns"], "fn": 5, "line": 0})
    assert not r["ok"] and "TypeError" in r["msg"]
    r = run_payload({"mode": "line", "nodes": g["nodes"], "conns": g["conns"], "fn": 10, "line": 2})   # adet=1: if gövdesine girilmez
    assert not r["ok"] and "çalışmadı" in r["msg"]


def test_sozdizimi_hatasi_yalniz_o_fonksiyonu_bozar():
    g = siparis()
    nodes = copy.deepcopy(g["nodes"])
    next(n for n in nodes if n["id"] == 3)["lines"] = [{"id": 30, "text": "if self.adet >"}]
    r = run({"nodes": nodes, "conns": g["conns"]})
    assert r["ok"] and r["values"]["5|r"] == pytest.approx(61.65)   # diğer birimler çalışır
    assert r["fns"]["3"]["err"]["msg"].startswith("SyntaxError")


def test_blok_satirlari_ve_diger_sinif_metodu_cagrisi():
    nodes = [
        {"id": 1, "t": "cls", "x": 0, "y": 0, "name": "Hesap", "inputs": [P(11, "k", "float", **{"def": "2.0"})], "props": []},
        F(2, 1, "kat", "float", [P(21, "x", "float")], ["return x * self.k"]),
        {"id": 3, "t": "cls", "x": 0, "y": 0, "name": "Dis", "inputs": [], "props": []},
        F(4, 3, "kullan", "float", [], [{"k": "b", "ref": {"t": "node", "id": 2}, "v": "r1"}, {"k": "b", "ref": {"t": "op", "op": "add"}, "v": "t"}, "return t"]),
        I(100, "float", "giris", "5"), I(101, "float", "bir", "1"),
    ]
    # blok 40: Hesap.kat(giris); blok 41: r1 + bir; son satır: return t
    conns = [C(1, "100|o", "4|b:40:p21"), C(2, "4|b:40:ret", "4|b:41:a"), C(3, "101|o", "4|b:41:b"), C(4, "101|o", "2|a:21")]   # kat'ın kendi çalışması için de girdi
    r = run({"nodes": nodes, "conns": conns})
    assert r["ok"] and r["errs"] == [], r["errs"]
    assert r["values"]["4|b:40:ret"] in (10.0, {"$f": "10.0"})
    assert r["fns"]["4"]["ret"] in (11.0, {"$f": "11.0"})


def test_hazir_sinif_registry_ve_calistirma():
    names = {c["name"]: c for c in registry()}
    sy = names["Sayac"]
    assert sy["module"] == "siniflar.ornek"
    assert [i["name"] for i in sy["inputs"]] == ["baslangic", "adim"] and sy["inputs"][1]["def"] == "1"
    assert [p["name"] for p in sy["props"]] == ["deger", "adim"]
    assert any(m["name"] == "artir" for m in sy["methods"])
    nodes = [{"id": 1, "t": "inst", "reg": "Sayac", "x": 0, "y": 0, "name": "sayac"}, I(2, "int", "ilk", "4")]
    r = run({"nodes": nodes, "conns": [C(1, "2|o", "1|i:1")]})
    assert r["ok"] and r["errs"] == []
    assert r["values"]["1|p:1"] == 4 and "$r" in r["values"]["1|s"]   # hazır sınıf nesnesi: repr olarak gelir
    alone = {"nodes": [nodes[0]], "conns": []}   # bağsız hazır sınıf kartı yalnız gösterim: kod/▶ Çalıştır'a girmez, kendi ▶'ı ile çalışır
    assert "Sayac" not in generate(Graph(alone["nodes"], []), None, run=False).display()
    assert run(alone)["objs"] == {} and run(alone, root=1, scope=[1])["objs"]["1"] is not None


def test_zaman_asimi_ve_uc_noktalar():
    client = TestClient(create_app())
    g = siparis()
    assert client.get("/api/kodsuz/registry").json()["classes"]
    assert "class Urun" in client.post("/api/kodsuz/code", json=g).json()["code"]
    res = client.post("/api/kodsuz/run", json={**g, "scope": None}).json()
    assert res["ok"] and res["values"]["8|r"] == pytest.approx(73.98)
    loop = {"nodes": [F(1, None, "dongu", "int", [], ["while True:", {"text": "pass", "ind": 1}])], "conns": []}
    res = client.post("/api/kodsuz/run", json={**loop, "scope": None, "timeout": 2}).json()
    assert not res["ok"] and "Zaman aşımı" in res["msg"]


def test_proje_klasoru_tarama_calistirma_ve_tasarim_kaydi(tmp_path):
    """Seçilen proje: yalnız seçili klasörler taranır, kod o projede çalışır, tuval projeye yazılır."""
    (tmp_path / "a" / "alt").mkdir(parents=True)
    (tmp_path / "b").mkdir()
    (tmp_path / ".venv").mkdir()
    (tmp_path / "a" / "kutu.py").write_text("class Kutu:\n    def __init__(self, en: int, boy: int = 2):\n        self.alan = en * boy\n", encoding="utf-8")
    (tmp_path / "a" / "alt" / "ic.py").write_text("class Ic:\n    pass\n", encoding="utf-8")
    (tmp_path / "b" / "diger.py").write_text("class Diger:\n    pass\n", encoding="utf-8")
    (tmp_path / ".venv" / "x.py").write_text("class Gizli:\n    pass\n", encoding="utf-8")
    root = str(tmp_path)
    client = TestClient(create_app())
    assert [d["dir"] for d in client.get("/api/kodsuz/tree", params={"root": root}).json()["dirs"]] == ["a", "a/alt", "b"]
    reg = client.get("/api/kodsuz/registry", params={"root": root, "dirs": '["a"]'}).json()["classes"]
    assert {c["name"]: c["module"] for c in reg} == {"Kutu": "a.kutu", "Ic": "a.alt.ic"}
    assert client.get("/api/kodsuz/registry", params={"root": root, "dirs": "[]"}).json()["classes"] == []
    g = {"nodes": [{"id": 1, "t": "inst", "reg": "Kutu", "x": 0, "y": 0, "name": "kutu"}, I(2, "int", "en", "3")], "conns": [C(3, "2|o", "1|i:1")], "proj": {"root": root, "dirs": ["a"]}}
    res = client.post("/api/kodsuz/run", json={**g, "scope": None}).json()
    assert res["ok"] and res["errs"] == [] and res["values"]["1|p:1"] == 6
    assert client.get("/api/kodsuz/design", params={"root": root}).json()["design"] is None
    assert client.put("/api/kodsuz/design", json={**g, "nid": 10, "view": {"k": 1, "x": 0, "y": 0}}).json()["ok"]
    d = client.get("/api/kodsuz/design", params={"root": root}).json()["design"]
    assert d["nid"] == 10 and d["dirs"] == ["a"] and len(d["nodes"]) == 2
    assert "from a.kutu import Kutu" in (tmp_path / "kodsuz_tasarim.py").read_text(encoding="utf-8")
    assert [d["dir"] for d in client.get("/api/kodsuz/tree", params={"root": root}).json()["dirs"]] == ["a", "a/alt", "b"]   # tasarım dosyası taramaya girmez
