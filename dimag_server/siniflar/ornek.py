"""Örnek hazır sınıf: paletteki "Hazır sınıflar" menüsünde görünür. Kendi sınıflarını bu klasöre ekle."""


class Sayac:
    """Adım adım artan sayaç."""

    def __init__(self, baslangic: int = 0, adim: int = 1):
        self.deger = baslangic
        self.adim = adim

    def artir(self, kez: int = 1) -> int:
        self.deger += self.adim * kez
        return self.deger
