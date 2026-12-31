# Kodsuz Kodlama Tuvali — Standart Çalışma Prosedürü (SOP)

Bu belge, "kodsuz kodlama" tuvalini **başka bir projede sıfırdan kurmak, çalıştırmak ve doğrulamak** için gereken her şeyi tek yerde toplar.
Belge kendi başına yeterlidir: DDimag'a (ya da başka bir projeye) bağımlı değildir. DDimag'daki gerçekleme yalnızca **referans uygulama**
olarak anılır (§15). Arayüz ↔ sunucu uçlarının kısa sözleşmesi `KODSUZ_SOZLESME.md`'dedir; bu SOP onun üstüne kuruludur ve çelişirse
sözleşme (veri biçimi için) ile bu belge (davranış için) birlikte düzeltilir.

Ölçü, sabit ve kural olarak yazılanlar **ölçülerek doğrulanmış** değerlerdir (§13); "yaklaşık" yazılmayanı değiştirme.

---

## 1. Amaç ve kapsam

Kullanıcı kod yazmadan **sınıf, fonksiyon, girdi, örnek** kartlarını bir tuvale koyar, tutamaçlarını kablolarla bağlar, gerektiğinde fonksiyon
gövdesine Python satırı ya da hazır blok koyar. Sistem:

1. Grafikten **gerçek, okunabilir Python** üretir (sağ panelde canlı gösterilir),
2. İstenince bu programı **gerçek Python yorumlayıcısında** çalıştırır, her satırın/çıkışın değerini ve hatayı tuvale geri yansıtır.

Kapsam dışı (bilinçli): bulut/çok kullanıcılı düzenleme, sürümleme, kod → grafik (ters çevirme), sandbox (bkz. §14 güvenlik).

**Altın kural:** Gösterilen kod = çalışan kod. Çalıştırma yalnızca hata yakalama ve değer kaydı için sarmalar ekler; mantığı değiştirmez.

---

## 2. Mimari

```
Tarayıcı (React/TS, kendi tuval motoru)
  ├─ Store: durum + geri al/yinele + localStorage + etkileşimler
  ├─ Engine (saf fonksiyonlar): yerleşim, tutamaç koordinatı, geçerlilik, sıralama, değer biçimleme
  └─ API: /registry  /code  /run  /line
Sunucu (Python, FastAPI)
  ├─ graph.py   : grafik → Python kodu + hazır sınıf kaydı (AST ile)
  ├─ runner.py  : AYRI SÜREÇ; kodu AST ile işaretler, exec eder, değer/hata toplar, JSON döner
  └─ router     : uçlar + süreç başlatma + zaman aşımı
```

Önemli tasarım kararları ve nedenleri:

| Karar | Neden |
|---|---|
| Tuval motoru **sabit ölçülü** (kart/satır yükseklikleri sayı), xyflow/React Flow **kullanılmaz** | Tutamaç koordinatı DOM ölçmeden hesaplanır; kablo çizimi, sığdır, boyutlandırma deterministik olur |
| Çalıştırma **gerçek Python** (tarayıcıda mini yorumlayıcı değil) | f-string, kapsam, torch/numpy, hata mesajları birebir Python olur |
| Çalıştırıcı **ayrı süreç** | Sonsuz döngü/ağır import sunucuyu etkilemez; zaman aşımında süreç öldürülür |
| Değerler yalnız **▶ ile** hesaplanır | Her düzenlemede çalıştırmak yorucu ve yanıltıcı; düzenleyince eski değerler soluk kalır |
| Kod üretimi **sunucuda** | Tek doğruluk kaynağı: kod paneli ile çalışan program aynı fonksiyondan çıkar |

---

## 3. Kavramlar ve düğüm türleri

Tuvaldeki her şey bir **düğüm**dür (`t`): `inp`, `cls`, `fn`, `inst`. Düğümler arasında **kablo** (`conn`) vardır.

| Tür | Görünüm / anlamı |
|---|---|
| `inp` (girdi) | Metin / Tam sayı / Ondalık / Liste değeri taşıyan küçük kart; tek çıkış tutamacı |
| `cls` (sınıf) | Solda **girdiler** (`__init__` parametreleri), sağda **özellikler** (property çıktıları), ortada boş bir **iç alan**; fonksiyonlar bu alana bırakılır |
| `fn` (fonksiyon) | Solda parametreler, sağda dönüş çıkışı, ortada **kod satırları**. `parent` varsa sınıfın metodudur. `init:true` ise sınıfın `__init__` gövdesidir |
| `inst` (örnek) | Bir sınıfın ayrı bir örneği: kendi girdileri, özellikleri, metotları ve **`s` (nesnenin kendisi)** çıkışı. Grafikteki sınıfa (`cls`) ya da hazır sınıfa (`reg`) bağlanır |

Tür adları: `text`, `int`, `float`, `list`, `bool`, `any`, `*` (her şeyle uyumlu) ve **herhangi bir sınıf adı** (kullanıcı sınıfı ya da hazır sınıf: `Tensor`…).

### 3.1 Sınıf kartının kuralları
* Girdiler sol kenarda; her girdinin **dış** tutamacı (`i:`) solda, **iç** tutamacı (`n:`) kartın içinde (`x+330`) durur.
* İç tutamaç **yalnızca o sınıfın kendi fonksiyonlarına** verir. Sınıfın çıktısı (`p:`) kendi fonksiyonlarına **bağlanamaz** (döngü olur; `valid()` reddeder).
* Girdi satırının altındaki boş satır = **"girdi ekle"** (`add` tutamacı): o satıra kablo bırakmak yeni girdi yaratır (adı kaynaktan alınır, türü kaynağın türü olur).
* Girdi varsayılan değeri (`def`) metin olarak girilir; varsayılanı olmayan girdiler Python imzasında varsayılanlılardan **önce** gelir.
* Özellikler sağ kenarda; kart ne kadar büyürse büyüsün özellik bloğu **altta** kalır.
* İç alana bırakılan fonksiyon o sınıfın metodu olur (`parent`); alanın dışına çıkarılırsa serbest fonksiyon olur. Silinen sınıfın metotları tuvale çıkar; `__init__` gövdesi sınıfla gider; sınıfın örnekleri silinir.

### 3.2 Fonksiyon kartı
* Parametreler solda (`a:<id>`), altlarında "parametre ekle" satırı (`add`): kabloyla yeni parametre yaratır.
* Dönüş çıkışı (`r`) sağda, kartın altında; türü kart üzerindeki tür rozetinden seçilir.
* **Kod satırları** iki çeşittir:
  * **Metin satırı** — düz Python. `Tab`/girinti sayısı `ind` (her seviye = 4 boşluk). `if/for/while` bloklarını girinti kurar.
    `ad = ...` biçimindeki atama satırı otomatik bir **çıkış tutamacı** (`b:<satır>:out`) gösterir; türü sağ taraftan kestirilir (`"…"`→text, `12`→int, `1.5`→float, `[…]`→list, değilse `*`).
  * **Blok satırı** (`k:'b'`) — hazır blok: `Çarp (a×b)`, `Topla (a+b)`, `Matris çarpımı (A@B)`, ya da grafikteki bir **girdi / fonksiyon / sınıf**ın çağrısı. Bloğun giriş/çıkış portları vardır; açık (`open`) ya da bağlıyken görünür.
* Satırlar **sıra numaralıdır**, tutamaçtan sürüklenerek **yeniden sıralanır**, bloklar **aç/kapa** yapılır.
* Kablo, bir blok satırından **kendisinden önceki** bir satıra çekilirse satır hedefin önüne taşınır (`reorderForConn`).
* Aynı fonksiyonun iki satırı arasında kablo serbest; bir satır kendi portlarına bağlanamaz.
* Her satırın solunda **tek satır ▶** vardır (bkz. §9.4).

### 3.3 Örnek (`inst`) kartı
* Grafik sınıfından (`cls:<id>`) ya da hazır sınıftan (`reg:"Ad"`) kurulur; adı `<sinifadi><sayac>` (küçük harf) başlar.
* `s` çıkışı **nesnenin kendisidir**; türü sınıf adıdır → başka bir kartın o türdeki parametresine verilebilir.
* Metot çıkışı `m<fnId>`, metot parametresi `a<fnId>_<paramId>`.
* Sınıfı **çoğaltmak** (duplicate) mümkündür; aynı sınıfın birden çok örneği bağımsız çalışır.

---

## 4. Veri modeli (JSON — durumun tamamı)

```
Graph  = { nodes: Node[], conns: Conn[], nid: number, view:{k,x,y} }   // kalıcılık: yalnız bunlar
Node   = { id, t, x, y, w?, h?, name, color? } ∪ tür alanları
  inp  : kind:'text'|'int'|'float'|'list', value:string
  cls  : inputs:Param[], props:Param[]
  fn   : parent?:number|null, init?:true, type:string, params:Param[], lines:Line[]
  inst : cls?:number  |  reg?:string
Param  = { id, name, type, def? }
Line   = { id, text, ind? }   |   { id, k:'b', ref:{t:'op',op:'mul'|'add'|'matmul'} | {t:'node',id}, v:string, open?:bool, ind? }
Conn   = { id, from:"<nodeId>|<handle>", to:"<nodeId>|<handle>" }
```
* `id`ler tek bir sayaçtan (`nid`) gelir. Her değişiklik `nid += 2` (düğüm + bir yedek), kablo eklemek `+1`. Sayaç kalıcıdır; **yeniden kullanılmaz**.
* Hazır sınıf kaydındaki (`registry`) `id`ler 1'den başlayan **konum numaralarıdır**; istemci ve sunucu aynı numarayı kullanmak zorundadır.
* Çalıştırma sonucu (`ran`) kalıcı **değildir** (sayfa yenilenince değerler kaybolur).

### 4.1 Tutamaç anahtarları — `"<nodeId>|<handle>"`

| Düğüm | Tutamaç | Yön | Anlam |
|---|---|---|---|
| inp | `o` | çıkış | değer |
| cls | `i:<inputId>` | giriş | `__init__` argümanı |
| cls | `add` | giriş | kabloyla yeni girdi |
| cls | `n:<inputId>` | çıkış (iç) | yalnız kendi fonksiyonlarına |
| cls | `p:<propId>` | çıkış | özellik |
| fn | `a:<paramId>` | giriş | parametre |
| fn | `add` | giriş | kabloyla yeni parametre |
| fn | `r` | çıkış | dönüş değeri |
| fn | `b:<lineId>:<port>` | giriş/çıkış | satır/blok portu |
| inst | `i:<id>` / `p:<id>` | giriş / çıkış | girdi / özellik |
| inst | `m<fnId>` | çıkış | metot dönüşü |
| inst | `a<fnId>_<paramId>` | giriş | metot parametresi |
| inst | `s` | çıkış | nesnenin kendisi (tür = sınıf adı) |

Satır port adları: **op** → girişler `a`,`b` (matmul: `A`,`B`), çıkış `out`; **ref fn** → girişler `p<paramId>`, çıkış `ret`;
**ref cls** → girişler `i<inputId>`, çıkışlar `o<propId>`; **ref inp** → çıkış `v`; **atama metin satırı** → çıkış `out`.

---

## 5. Yerleşim (sabit ölçüler) — tutamaç koordinatı bunlardan hesaplanır

Kart içi her şey piksel sabitidir; `layout()` **DOM ölçmez**. Birim: dünya pikseli (zoom'dan bağımsız).

| Sabit | Değer |
|---|---|
| Satır adımı: girdi/parametre | 36 |
| Satır adımı: özellik | 30 |
| Bölüm başlığı yüksekliği | 32 |
| Boş bölüm (özellik/metot yok) yüksekliği | 26 |
| Metin satırı yüksekliği | 28 |
| Blok satırı yüksekliği | `30 + 22·(görünür port) + (önizleme? 20·n + 8) + 4` |
| Kart alt boşluğu | 12.5 |
| Sınıf: üst başlık bloğu | 84.5 (girdilerin ilk satırı bunun altında) |
| Sınıf: iç alan sol kenarı / sağ payı | `x+348.5` / `w−364`; alan yüksekliği `h−97−outBlock−2` |
| Sınıf: iç tutamaç x | `x+330` |
| `outBlock(sınıf)` | `32 + (özellik>0 ? 30·n : 26)` |
| Fonksiyon: başlık bloğu | 62.5 |
| Örnek: başlık bloğu | 62.5 |
| Örnek `s` tutamacı | `(x+w, y+15)` |
| Girdi kartı tutamacı | `(x+w, y+73.5)`; en küçük yükseklik 141 |
| En küçük genişlik | girdi 150 · sınıf 570 · diğer 220 |
| Varsayılan genişlik | sınıf 700 · fn 260 · örnek 280 · girdi 200 |

**Tutamaç y'leri:** girdi/parametre satırı `y0 + 36·k + 16`; özellik satırı `… + 30·k + 15`; fn dönüşü `y + h − 12.5 − 15`; blok portu `taban + 30 + 22·j + 11`.

**Kart yüksekliği** = en küçük yükseklik (içeriğe göre) ile kullanıcının verdiği `h`'nin büyüğü. **Sınıf**, içindeki fonksiyonların sağ/alt kenarını da kapsayacak kadar büyür (`k.x + w + 364`, `k.y + h + …`).
Kart **8 kenar/köşeden** boyutlandırılır (`n s e w ne nw se sw`); en küçük ölçünün altına inmez; sınıf içindeki fonksiyonun konumu `≥ 0` tutulur.

> Ölçü değiştirmek tutamaç hesabını, kablo çizimini ve "sığdır"ı birlikte bozar. Değiştirirsen §13.1'deki karşılaştırma testini yeniden koş.

---

## 6. Etkileşim kuralları

### 6.1 Kablolama (iki yol, ikisi de zorunlu)
1. **Tıkla–tıkla:** çıkış tutamacına tıkla (bekleyen kaynak = `pend`, vurgulanır), sonra bir giriş tutamacına tıkla. Aynı çıkışa tekrar tıklamak seçimi bırakır.
2. **Sürükle–bırak:** tutamaçtan sürükle (5 px eşiği), bırakınca **18/zoom px** yarıçapındaki en yakın **karşı yönlü** tutamaç seçilir. Girişten çıkışa doğru sürükleme de çalışır.

Bağlama koşulu: `tok(türA, türB)` **ve** `valid(from, to)`.
* `tok`: türler eşit, ya da biri `*`/`any`.
* `valid`: aynı düğüm içi bağlantı yalnız iki **farklı satır** arasında olabilir; `n:` çıkışı yalnız o sınıfın çocuğuna gider; bir sınıf kendi çocuğuna çıkış veremez; çocuk fonksiyon, ebeveyn sınıfın giriş/`add` tutamacına bağlanamaz.
* Bir girişe **tek kablo** gelir; yenisi eskisini değiştirir.
* `add` tutamacına bırakma: yeni girdi/parametre oluşur (adı kaynağın adı; kaynak inst özelliği/metodu ise onun adı, aksi halde `parametreN`/`girdiN`).
* Kablo seçilir (tıkla), **Delete/Backspace** siler. Seçili kablonun taşıdığı değer çalıştırılmışsa önizlenir.
* Her değişiklikten sonra **geçersiz kalan kablolar otomatik atılır** (tür ya da kural bozulmuşsa; ör. bir parametrenin türü değiştirildi).

### 6.2 Sürükleme ve bırakma
* Kartı gövdesinden sürükle; `input, textarea, button, tutamaç, renk noktası, rozet, kapatma, boyut kolu` üzerinde sürükleme **başlamaz**.
* Fonksiyon kartı bırakılırken **merkezinin x'i ve üstten 15 px'i** bir sınıfın iç alanındaysa o sınıfa taşınır (`parent`), konum iç alana göre göreceli saklanır; dışarıdaysa serbest olur.
* Boş alanı sürüklemek **pan**, tekerlek **zoom** (imleç odaklı, `exp(-Δ·0.0015)`, sınır **0.2–2**).
* **Sığdır:** tüm kartların sınır kutusu, üst/yan panel payları düşülmüş alana sığdırılır (en çok 1.2×).

### 6.3 Renk ve ad
* Her kartta **renk noktası** vardır; tıklayınca 7 renklik palet açılır (`#4c6ef5 #2f9e44 #f59f00 #e8553d #2f9e8f #ae3ec9 #12b886`). Kartın `--accent` değişkeni tüm vurgu rengini belirler (kenar parıltısı, başlık, rozet).
* Varsayılan renkler: sınıf mavi, fonksiyon yeşil, örnek mor.
* Adlar düzenlenir; sunucuda `idf()` ile Python tanımlayıcısına çevrilir (boşluk → `_`, boşsa `_`).

### 6.4 Tür rozeti
Rozete tıklamak türü döndürür: `text → int → float → list → (grafikteki sınıf adları) → (hazır sınıf adları ve kayıtta geçen diğer türler) → text`.

### 6.5 Geri al / yinele / kalıcılık
* **Geri al/yinele:** Ctrl+Z, Ctrl+Y (ya da Ctrl+Shift+Z); en çok **100** adım; düğüm+kablo anlık görüntüsü. Konum/boyut/renk de geri alınır.
* **Yazım birleştirme:** art arda aynı `tag` ile yazılan düzenlemeler **1.2 sn** içinde tek geri alma adımıdır (ör. ad yazarken her harf ayrı adım olmaz).
* **Kalıcılık:** düğümler, kablolar, `nid` ve görünüm (`view`) `localStorage`'a **300 ms gecikmeyle** yazılır. Anahtar: `<önek>:kodsuz:v1[:<senaryo>]`. Depolama kapalıysa varsayılan tuval açılır, hata vermez. Tuval "sürekli sıfırlanmaz".
* **Sıfırla:** alt çubuktaki çöp kutusu **onay ister**, geri alınabilir.
* **Klavye:** yazı kutusundayken (input/textarea) kısayollar **çalışmaz**.

---

## 7. Hazır sınıf kaydı (registry)

Amaç: proje içindeki **mevcut Python sınıflarını** paletten "Hazır sınıflar" menüsüyle tuvale örnek olarak eklemek.

* Sunucu, bir klasördeki `*.py` dosyalarını **AST ile okur** (modülü **içe aktarmaz** → torch gibi ağır bağımlılıklar yüklenmez). Dosya değişince kayıt yenilenir.
* Her sınıf için: `name`, `module` (içe aktarma yolu), `doc` (ilk docstring satırı), `inputs` (`__init__` parametreleri; `self` ve istenmeyen teknik parametreler — ör. `device` — atılır), `props` (`self.x = …` ile atanan öznitelikler), `methods` (genel metotlar + parametreler).
* Tür, Python ek açıklamasından (`: int`, `-> Tensor`) çıkarılır; yoksa `*`. Varsayılan değer metni `def`'e yazılır. `None` varsayılanı "isteğe bağlı"dır.
* Kaydın `id`leri **1 tabanlı konum numarası**dır (§4).
* Hazır sınıfın gövdesi **düzenlenmez**; kartta yalnız imza görünür. Çıktı türleri (`Tensor` vb.) tür rozeti döngüsüne girer; kullanıcı kendi fonksiyonunun dönüşünü `Tensor` yapıp gövdesine gerçek kod (`import torch` / `return torch.randn(2, 4)`) yazarak hazır sınıfın parametresini besleyebilir.
* Üretilen kodda her hazır sınıf için `from <module> import <Sinif>` satırı eklenir. Hazır sınıfın metot çağrısında yalnız **bağlı** parametreler anahtar-sözcükle (`ad=ifade`) verilir; diğerlerini sınıfın kendi varsayılanı karşılar.

---

## 8. Kod üretimi (sunucu: `generate`)

Girdi: `nodes`, `conns`, isteğe `scope` (yalnız bu düğümler), `run` (çalıştırma kipi), `force`. Çıktı (`Gen`): `header`, `defs`, `units`, kaynak haritaları, sıralı birimler.
Kod **üç parça**dır ve **bu sırayla** dizilir:

### 8.1 Üst bilgi
1. `from __future__ import annotations` — yalnız temel olmayan bir tür (sınıf adı) imzada geçiyorsa.
2. Hazır sınıf içe aktarmaları (modül adına göre sıralı).
3. **Girdi değişkenleri:** her `inp` için `ad = <değişmez>`. `lit(kind, value)`: `text`→tırnaklı, `int`→tam sayı, `float`→ondalık (tamsayı değerli ise `5.0`), `list`→`[…]` (virgülle ayrılmış, sayı/metin ayrımıyla). Boş/geçersiz değer güvenli varsayılana düşer.

### 8.2 Tanımlar
* Her `cls` → `class Ad:`; `__init__(self, …)` — girdi sırası: **varsayılansız olanlar, sonra varsayılanlılar**; gövde: `self.x = x` (girdiler), özelliklerden girdi olmayanlar için `self.p = None`, ardından `__init__` fonksiyonunun satırları.
* Sınıfın metotları → `def ad(self, parametreler) -> dönüş:`; parametresi sınıfın **iç tutamacından** besleniyorsa imzadan çıkar, gövdenin başına `p = self.girdi` eklenir.
* Serbest fonksiyonlar → `def ad(...)`.
* Tür ek açıklaması: `text→str`, `int`, `float`, `list`, `bool`; sınıf adı olduğu gibi; `*`/`any` ek açıklamasızdır.
* Satır kodu: metin satırı olduğu gibi (`ind × 4` boşluk girinti); **blok satırı** →
  * op: `v = a * b` · `v = a + b` · `v = A @ B` (bağlı olmayan giriş `None`)
  * girdi: `v = girdi_adi`
  * sınıf: `v = Sinif(girdi=ifade, …)` (yalnız bağlı olanlar) — çıkış portları `v.ozellik`
  * fonksiyon: `v = [self.|ornek.]fn(arg1, arg2…)` (bağlı olmayan `None`); aynı sınıfın metodu `self.`, başka sınıfınki örnek değişkeniyle.
* Boş gövdeye `pass` eklenir. Silinmiş öğeye başvuran blok `# silinmiş öğe` yorumu olur.
* Her üretilen satır, **kaynak haritasına** (kod satırı → fonksiyon + satır kimliği) yazılır; hata ve satır değeri arayüzdeki satıra buradan bağlanır.

### 8.3 Birimler (bağımlılık sırasıyla)
* **Sınıf tekil örneği:** `ornek = Sinif(girdi=kaynak…)` — bağlı olmayan, varsayılansız girdi `None`.
* **Fonksiyon çağrısı:** metot ise `sinif_ornegi.fn(args)`; değişken adı `ornek_fn` (metot) ya da `fn_sonuc` (serbest).
* **Örnek düğümü:** `ad = Sinif(...)`, ardından kullanılan her metot için `ad_metot = ad.metot(...)`.
* Sıralama: her birim, kendisine kablo getiren kaynakların birimlerinden **sonra** gelir (DFS topolojik sıra). Gövdesinde başka sınıfın metodunu çağıran fonksiyon, o sınıfın örneğinden sonra gelir.
* Kaynak ifadesi (`src_expr`): girdi → adı; örnek `s` → adı; örnek özelliği → `ad.ozellik`; sınıf özelliği → `sinif_adi_kucuk.ozellik`; fonksiyon → dönüş değişkeni; blok portu → bloğun değişkeni.

### 8.4 Gösterilen kod / çalıştırılan kod
* **Gösterilen kod** (`display`): header + defs + gölge olmayan birimler. Yalnızca **bağlı/kullanılan** öğeler görünür.
* **Çalıştırma kipinde** (`run=True`) bağlanmamış sınıf ve fonksiyonlar için de **gölge birim** eklenir (kendi başına çalışabilsinler diye); gölge birimler gösterilen kodda yoktur.
* **Gizli tekil örnek kuralı:** bir sınıfın örnek (`inst`) düğümü varsa ve sınıf kartı/fonksiyonları örnek düğümleri dışında hiçbir şeye bağlı değilse, sınıfın "tekil örneği" üretilmez (yoksa hayalet örnek hata/değer üretir). Kullanıcı o sınıfı ya da metodunu açıkça çalıştırırsa (`root`/satır ▶) `force` ile üretilir.

---

## 9. Çalıştırma

### 9.1 Süreç modeli
* Sunucu her çalıştırmada **yeni bir alt süreç** açar: `python -m <paket>.runner`; yük JSON olarak **stdin**'den gider, sonuç JSON olarak **stdout**'tan gelir. stdio **UTF-8**'e zorlanır (Windows).
* Zaman aşımı varsayılan **20 sn**, üst sınır **120 sn**; aşılınca süreç öldürülür, yanıt `{ok:false, msg:"Zaman aşımı (N sn)…"}`.
* Süreç çökerse / geçersiz çıktı verirse anlamlı `{ok:false,msg}` döner (sunucu çökmez).

### 9.2 Programın hazırlanması
1. `generate(..., run=True)` ile kod üretilir.
2. Tanımlardaki **fonksiyon gövdeleri AST ile işaretlenir**: her ifade için değer kaydeden çağrılar eklenir (`_kz_*` önekli yardımcılar — Python'un sınıf içi `__ad` isim bozmasına takılmamak için tek alt çizgi).
   * atama → atanan ad + değer · `return` → değer · ifade → değer · `if/elif` → koşul (bool) · `while` → koşul + tur sayısı · `for` → yinelenen öğe sayısı.
3. Her **birim** `try/except` ile sarılır: hata olursa birimin değişkeni `None` olur, hata kaydedilir (`title`, `msg`, satır), **akış sürer** (arayüzdeki "başarısız çalışma → None").
4. **Sözdizimi hatası** yalnızca o fonksiyonun gövdesini bozar: gövde, hatayı çağrıldığında fırlatan tek ifadeyle değişir; diğer birimler çalışır.
5. `exec` yapılır; `print` çıktısı yakalanır (son 4000 karakter).

### 9.3 Çalıştırma kipleri

| İstek | Kapsam |
|---|---|
| **Çalıştır** (üst çubuk) | `scope = null` → tüm tuval |
| **Seçileni çalıştır** / kartın ▶'ı | `scope = upstream(kök)`; `root = kök` |
| **Satır ▶** (`/line`) | satırı, kendinden önceki satırlarla **tolerant** oynatır |

`upstream(kök)`: kök + ebeveyn sınıf + çocuk fonksiyonlar + o sınıfın örnekleri + kablolarla gelen **tüm** kaynaklar + gövdesindeki blokların başvurduğu düğümler (tekrarlı gezinme).

### 9.4 Satır kipi (tolerant)
Hedef satırdan **önceki** satırlar çalışır; bunlardaki **hata ve `return` yok sayılır** (değer yine hesaplanır, fonksiyon bitmez); hedeften **sonrası atılır**. Hedef satır hiç çalışmadıysa (üstündeki `if` içine girilmediyse) `"Satır çalışmadı…"` döner.
Sonuç: `{ok:true,val}` ya da `{ok:false,msg}`.

### 9.5 Yanıt (özet)
```
{ ok:true, ms, code,
  values:{ "<handle>": V },                    // hesaplanan çıkışlar + girişlere gelen etkin değer (+ inp için "<id>|o")
  fns:{ "<fnId>": { err:null|{line,msg}, args:[V], ret:V, lines:{ "<lineId>": L } } },
  objs:{ "<nodeId>": V },                      // sınıf tekil örneği ve inst nesneleri
  errs:[ {node,title,msg} ],                   // Sonuç panelindeki hata satırları
  stdout }
L = {k:'a',name,val} | {k:'r',val} | {k:'x',val} | {k:'c',val:bool} | {k:'l',n} | {k:'e',msg}
```
`k`: **a**tama, **r**eturn, e**x**pression, **c**oşul, **l**oop (tur sayısı), **e**rror.

### 9.6 Değer kodlaması V (JSON, kayıpsız ve küçük)
| Python | JSON |
|---|---|
| None/bool/int/str | olduğu gibi |
| float | sayı; **tamsayı değerli** (`2.0`), `nan`, `inf` → `{"$f":"2.0"}` (aksi halde int ile karışırdı) |
| list | dizi; 200'den uzunsa `{"$l":[…200], "$n":gerçekUzunluk}` |
| tuple | `{"$t":[…]}` |
| dict | `{"$d":[[k,v],…]}` |
| nesne | `{"$o":"Sinif","a":{ad:V}}` (genel öznitelikler) |
| tensör/ndarray | `{"$x":"tensor","shape":[…],"dtype":"float32","v":[ilk ~64 değer]}` |
| diğer | `{"$r":"repr(...)"}` (en çok 20000 karakter) |

İstemci gösterimi (`fmt`): Python benzeri (`True/False/None`, tek tırnaklı metin, `[…]`, `(…,)`, `{k: v}`, `Sinif(a=…)`, `tensor[2×4 float32] […]`); uzun diziler `…` ile kısalır, "göz" penceresinde 500 öğeye kadar tam gösterilir. **Hesaplanmamış değer boş** gösterilir (`None` değil — `None` gerçek bir sonuçtur).

---

## 10. Çalıştırma sonuçlarının arayüzdeki karşılığı

* Değerler **yalnızca ▶'dan sonra** görünür. Çalıştırmadan sonra herhangi bir düzenleme (konum/boyut/renk hariç) değerleri **soluk/eski** yapar ve "⚠ Değişiklik var — değerler eski, yeniden çalıştır" uyarısı çıkar. Eski/yeni ayrımı için düğüm+kablo imzası (`sig`; `x,y,w,h,color,open` hariç) çalıştırma anındakiyle karşılaştırılır.
* **Üst çubuk:** `▶ Çalıştır` (tümü), `▶ <seçili> çalıştır`, `Temizle` (değerleri gizle), `Koyu tema`.
* **Kablo etiketi:** çalıştırılmış kablo, taşıdığı değeri ve türünü rozetle gösterir; kabloya tıklayınca tam değer açılır.
* **Göz ikonu:** her parametre/çıktının yanında; tıklayınca değer penceresi (uzun değerler kaydırılır, kopyalanabilir).
* **Satır değerleri:** atama satırında `ad = değer`; `return` satırında dönüş; koşulda `True/False`; döngüde tur sayısı; hata satırında kırmızı mesaj.
* **Sonuç paneli** (sağda): satır başına bir kayıt — girdi değerleri, sınıf/örnek nesneleri, fonksiyon dönüşleri, **hatalar** (başlık: `fonksiyon · satır N`). Her kayıtta ve "hepsini kopyala"da **kopyala** düğmesi. `print` çıktısı ayrı kutuda. Gizli tekil örneklerin kayıtları listelenmez.
* **Kod paneli** (sağda): sunucudan gelen kod, düzenlemeden **300 ms** sonra yenilenir; istek hata verirse son kod korunur.
* Tüm düğmelerde **tooltip** (`title`) vardır; ikonlar yanlarında yazıyla birlikte kullanılır.

---

## 11. Arayüz sözleşmesi (uçlar)

| Uç | İstek | Yanıt |
|---|---|---|
| `GET /registry` | — | `{classes:[{name,module,doc,inputs,props,methods}]}` |
| `POST /code` | `{nodes,conns}` | `{code}` |
| `POST /run` | `{nodes,conns,scope:null\|number[],root?:number,timeout?:number}` | §9.5 ya da `{ok:false,msg}` |
| `POST /line` | `{nodes,conns,fn,line /*dizin*/,timeout?}` | `{ok:true,val}` \| `{ok:false,msg}` |

Ön ek ürüne göre seçilir (referans uygulamada `/api/kodsuz`). Hata yanıtı her zaman **200 + `ok:false`** biçimindedir (istemci tek yol işler).

---

## 12. Görünüm ve tema (bire bir uygulanacaklar)

* Açık, **noktalı ızgara** zeminli tuval; kartlar **yuvarlatılmış, neon parıltılı kenarlı**; tek bir `--accent` değişkeni kartın tüm vurgusunu taşır. Başka yerde sabit renk kullanma.
* **Tutamaçlar:** küçük yuvarlak; giriş solda, çıkış sağda; bekleyen kaynak vurgulanır; geçersiz hedefler soluklaşır. Çıkış değeri varsa üstünde rozet.
* **Kablolar:** köşeleri yuvarlatılmış dik (smoothstep) yol, hareketli kesikli akış; `wirePts`: hedef kaynağın sağındaysa tek orta dikey, değilse kaynaktan **26 px** çıkıp sarmal yol. Köşe yarıçapı **7** (`roundPath(pts, 7)`); sürükleme sırasındaki geçici kablo da aynı yarıçapı kullanır. Kablo rengi kaynak kartın rengidir.
* **Tema:** açık/koyu anahtarı (üst çubuk). Koyu tema `localStorage`'da saklanır; renkler CSS değişkenleriyle (`--bs-body-bg`, `--bs-secondary-color` vb.) çözülür, bileşenler sabit renk kullanmaz.
* **CSS önek:** tüm sınıflar `mm-` önekli (başka sayfayla çakışmasın).
* Metin dili Türkçe; her satır/düğme için **ikon + yazı**.
* Alt çubuk: geri al, yinele, uzaklaştır, `%` göstergesi, yakınlaştır, sığdır, sıfırla. Üst çubuk: başlık + ipucu satırı + çalıştırma düğmeleri + tema. Alt orta: palet (Sınıf, Fonksiyon, Metin, Tam sayı, Ondalık, Liste, Hazır sınıflar ▾).

---

## 13. Doğrulama prosedürü (kabul ölçütleri)

### 13.1 Yerleşim eşleşmesi
Aynı grafik için `layout()` çıktısını (her tutamaç x,y) **referans motor**la karşılaştır (referans uygulamada artifact `Main.dc.html`). Tüm tutamaçlar **birebir** aynı olmalı. Referansta 70 tutamaç denendi, fark 0.
Bilinen, bilinçli fark: örnek kartının `s` tutamacı y=15 (görsel merkez ≈ 25.5).

### 13.2 Sunucu testleri (hepsi geçmeli)
1. **Kod = çalışan program:** gösterilen kodu düz `exec` et; sonuçlar `/run` değerleriyle **aynı** olmalı.
2. **Örnek senaryo "Sipariş"** (3 ilişkili sınıf: `Urun` — iki örnek + `__init__` gövdesi, `Sepet`, `Fatura`): beklenen değerler `kalem.tutar=37.5`, `defter.vergili=9.6`, `kalem.vergili=13.5`, `sepet.toplam=61.65`, `fatura.genel=73.98`, `sepet.ozet='Ayşe: 61.65 TL'`.
3. Örneği olan bağsız sınıfın tekil örneği **hata/değer üretmez**.
4. **Hata:** `ara = a + "x"` → `TypeError`, hata satırı doğru, birim değişkeni `None`, akış sürer, Sonuç'ta `satır 1` başlıklı kayıt.
5. **Satır kipi:** önceki satırdaki hata yutulur; hedefin kendi hatası döner; girinti nedeniyle çalışmayan satır `"çalışmadı"`.
6. **Sözdizimi hatası** yalnız o fonksiyonu bozar.
7. **Blok satırları** (op + başka sınıfın metodu) doğru kod üretir/çalıştırır.
8. **Hazır sınıf:** kayıtta alanlar/varsayılanlar doğru; örnek kurulur; `Tensor` akışı (kullanıcı fonksiyonu → hazır sınıf metodu) gerçek tensörle çalışır.
9. **Sonsuz döngü** `timeout=2` ile `"Zaman aşımı"` döner.
10. Gerçek Python ile **36 kıyas durumu** (f-string, biçimlendirme, dilimleme, comprehension, lambda, dict/tuple, `import math`, `if/for/while`): arayüzdeki beklenen = Python çıktısı.

### 13.3 Elle (tarayıcıda) kontrol listesi
- [ ] Sınıf ekle → girdi/özellik ekle (kabloyla `add`) → fonksiyonu iç alana **sürükle-bırak**; dışarı çıkarınca serbest kalır.
- [ ] 8 kenar/köşeden boyutlandır; en küçük ölçüde durur.
- [ ] Tıkla–tıkla **ve** sürükle–bırak ile kablo; geçersiz hedefte kablo oluşmaz; girişe ikinci kablo ilkini değiştirir.
- [ ] İç (`n:`) tutamaç yalnız kendi fonksiyonuna bağlanır; sınıf çıktısı kendi fonksiyonuna bağlanmaz.
- [ ] Satır ekle (metin/blok), Tab ile girintile, sürükleyerek sırala, blok aç/kapa; öne bağlanan blok yukarı taşınır.
- [ ] Ctrl+Z/Y; ad yazarken tek adım; sayfa yenileyince tuval, zoom/pan aynı.
- [ ] ▶ Çalıştır → değerler; bir kartı düzenle → değerler soluk + uyarı; ▶ seçili → yalnız bağlı olanlar.
- [ ] Hata satırı kırmızı; Sonuç'ta kopyalanır; kabloya tıklayınca değer.
- [ ] Hazır sınıf ekle → çalıştır → nesne değeri; `s` tutamacıyla başka karta ver.
- [ ] Koyu tema; kapalı `localStorage`'da açılış.

---

## 14. Güvenlik ve sınırlar

* **Kullanıcı kodu sandbox'sız, sunucunun Python ortamında çalışır.** Yalnız **localhost**'a bağla; dış ağa açma. Çok kullanıcılı/uzak kullanım gerekirse önce kapsayıcı/kullanıcı ayrımı, `import` ve dosya/ağ kısıtı eklenmeli (bu SOP'un kapsamı dışında).
* Çalıştırıcı sunucu sürecinden ayrıdır ama aynı kullanıcı hesabıyla çalışır; zaman aşımı yalnız süreyi sınırlar, bellek/CPU/dosya erişimini sınırlamaz.
* Sonuç boyutu sınırlıdır (liste 200, metin 20000, tensör 64, print 4000); bunların ötesi kırpılır.
* Yalnız **bu sürümde** olmayanlar: ters çevirme (kod → grafik), çok kullanıcılı düzenleme, hata ayıklayıcı (adım adım), dosya olarak dışa aktarma.

---

## 15. Başka projeye kurma adımları

Her adımın sonunda belirtilen doğrulamayı yap; **doğrulanmadan sonrakine geçme**.

1. **Sunucu çekirdeği:** `graph.py` (idf, lit, Graph, generate) → doğrulama: §13.2-1, 2 (siparis senaryosu kod üretimi, `exec` ile değerler).
2. **Çalıştırıcı:** `runner.py` (V kodlaması, State, Instrumenter, `_compile`, `run_payload`) → §13.2-3…7, 10.
3. **Uçlar + alt süreç + zaman aşımı:** router → §13.2-9; `/registry` → §13.2-8.
4. **Hazır sınıf klasörünü seç:** kayıt `registry()` içindeki klasör sabiti (referansta `dimag/`); modül yolu (`module`) o projedeki içe aktarma yoluyla uyumlu olmalı; kodun çalışacağı `cwd`/`sys.path` proje kökü olmalı.
5. **Motor (`engine`):** sabit ölçüler, `layout`, `valid`, `tok`, `reorderForConn`, `upstream`, `sig`, `fmt` → §13.1.
6. **Store:** durum, geri al/yinele, kalıcılık, kablolama, sürükle/boyutlandır/sırala, çalıştırma → §13.3.
7. **Bileşenler:** kartlar, kablolar, paneller, çubuklar, palet; stil dosyası (`mm-` önekli, tek `--accent`).
8. **Giriş noktası:** ayrı sayfa (referansta `kodsuz.html`); derleme sistemine **çok sayfalı girdi** olarak ekle (yeni dosya build'e girmezse çıktıda olmaz).
9. **Depolama anahtarı önekini** projeye göre değiştir (referansta `dimag:`).
10. Sunucuyu aç, `Sipariş` senaryosunu (`?scenario=siparis`) yükle, **▶ Çalıştır**: §13.2-2'deki değerleri gör.

### Projeye özel (değiştirilecek) noktalar
| Nokta | Referansta |
|---|---|
| Hazır sınıf klasörü | `dimag/` |
| Uç ön eki | `/api/kodsuz` |
| localStorage önek | `dimag:kodsuz:v1` |
| Giriş sayfası | `kodsuz.html` + `src/kodsuz/` |
| Sunucu çerçevesi | FastAPI; `app.py`'ye 2 satır (import + `include_router`) |
| Python ortamı | proje sanal ortamı (çalıştırıcı `sys.executable` ile açılır) |

---

## 16. Bilinen ödünleşimler ve ileri işler

* Özel tuval motoru, xyflow'a göre daha çok kod ister; karşılığında DOM ölçümü olmadan hassas tutamaç/kablo ve bire bir artifact eşleşmesi verir.
* Tür sistemi **gevşek** (`*`/`any`); statik tür denetimi yok, hata çalışma anında Python'dan gelir.
* Gizli tekil örnek kuralı görünmeyen bir davranıştır; kullanıcıyı şaşırtırsa kartta "örneği var, tek başına çalışmaz" ipucu eklenebilir.
* İleri işler: dışa aktar (`.py` indir), kod → grafik, çok seçimli taşıma/silme, kopyala–yapıştır, sandbox.
