# Kodsuz kodlama arayüzü — sözleşme (arayüz ↔ sunucu)

Referans tasarım/davranış: **`Main.dc.html`** (Claude artifact; yerel kopya
`C:\Users\BUROSTATIK\AppData\Local\Temp\claude\C--Projeler-PythonProjects-AIA\9b5ef058-a801-4737-88aa-dc77f823bf10\scratchpad\mm\project\Main.dc.html`,
test senaryosu `scenarioSiparis()` aynı dosyada). Arayüz bu dosyanın **birebir** karşılığıdır (görünüm, yerleşim ölçüleri, sürükleme/boyutlandırma,
kablolar, geri al/yinele, kalıcılık, zoom). Değişen tek şey **çalıştırma**: artık tarayıcıdaki mini yorumlayıcı değil, sunucudaki **gerçek Python**.

Arayüz `ui/src/kodsuz/` altında, ayrı sayfa olarak (`ui/kodsuz.html` → `/kodsuz.html`); eski mindmap arayüzüne dokunulmaz.
Sunucu `server/kodsuz.py` (uçlar) + `server/kodsuz_runner.py` (ayrı süreçte çalıştırıcı).

## 1. Grafik modeli (artifact'teki state ile aynı)

```
node (hepsi): { id:number, t:'inp'|'cls'|'fn'|'inst', x, y, w?, h?, name:string, color?:string }
inp : { kind:'text'|'int'|'float'|'list', value:string }
cls : { inputs:[{id,name,type,def?}], props:[{id,name,type}] }                   // def: varsayılan değer metni
fn  : { parent?:classId, init?:true, type:string /*dönüş*/, params:[{id,name,type}],
        lines:[ {id,text,ind?} | {id,k:'b',ref:{t:'op',op:'mul'|'add'|'matmul'}|{t:'node',id},v:string,open?:bool,ind?} ] }
inst: { cls?:classNodeId, reg?:string /*hazır sınıf adı*/ }                        // ikisinden biri
conn: { id, from:string, to:string }       // "<nodeId>|<handle>"
```
`type` değerleri: `text`, `int`, `float`, `list` (kullanıcı değiştirir), ayrıca **herhangi bir sınıf adı** (grafikteki sınıf ya da hazır sınıf: `DVocab`, `Tensor`…),
`bool`, `any`. `*` = her türle uyumlu. İki tutamaç yalnız türleri eşitse ya da biri `*`/`any` ise bağlanır (`tok`).
Hazır sınıflarda parametre/çıktı türü sunucu kaydından gelir; kullanıcı kendi sınıfında tür rozetine tıklayınca
`text → int → float → list → (grafikteki sınıf adları) → (kayıttaki hazır sınıf adları ve kayıtta geçen diğer tür adları: `Tensor`…) → text` döner.
Kullanıcı bir fonksiyonun dönüşünü `Tensor` yapıp gövdesine gerçek Python yazabilir (`import torch` / `return torch.randn(2, 4)`); bu değer hazır sınıfın `Tensor` parametresine bağlanır.

### Tutamaç anahtarları (`<nodeId>|<handle>`)
| düğüm | tutamaç |
|---|---|
| inp | `o` (çıkış) |
| cls | `i:<inputId>` (giriş) · `add` (giriş; kabloyla yeni girdi) · `n:<inputId>` (iç çıkış → yalnız kendi içindeki fn'lere) · `p:<propId>` (çıkış) |
| fn | `a:<paramId>` (giriş) · `add` · `r` (dönüş çıkışı) · blok/satır portları `b:<lineId>:<port>` |
| inst | `i:<inputId>` (giriş) · `p:<propId>` (çıkış) · `m<fnId>` (metot dönüşü, çıkış) · `a<fnId>_<paramId>` (metot parametresi, giriş) · **`s`** (nesnenin kendisi, çıkış, türü = sınıf adı) |

Satır port adları (`b:<lineId>:<port>`): op → girişler `a`,`b` (matmul: `A`,`B`), çıkış `out`; `ref` fn → girişler `p<paramId>`, çıkış `ret`;
`ref` cls → girişler `i<inputId>`, çıkışlar `o<propId>`; `ref` inp → çıkış `v`; düz metin satırı atama ise çıkış `out` (atanan değişken).

Geçerlilik (`valid`) ve otomatik sıralama kuralları artifact'teki `valid()`, `reorderForConn()` ile aynıdır; `s` çıkışı yalnız aynı türdeki girişlere bağlanır.

### Hazır sınıflar (kayıt)
`GET /api/kodsuz/registry` → `{classes:[{name, module, doc, inputs:[{id,name,type,def?}], props:[{id,name,type}], methods:[{id,name,type,params:[{id,name,type,def?}]}]}]}`.
**Tüm `id`ler 1'den başlayan konum numaralarıdır** (sunucu ve arayüz aynı numarayı kullanır). `inst.reg` düğümü bu kayıttan kurulur:
girdi `i:<id>`, özellik `p:<id>`, metot `m<id>`, metot parametresi `a<mid>_<pid>`, nesne `s`.
Hazır sınıfın gövdesi düzenlenmez; kartta yalnız imza görünür.

## 2. Uçlar

* `POST /api/kodsuz/code`  `{nodes, conns}` → `{code:string}` — sağ paneldeki Python kodu (artifact'teki "kod üretimi" ile aynı biçim:
  girdi değişkenleri, sınıf/fonksiyon tanımları, bağımlılık sırasına dizilmiş örnek/çağrı satırları; hazır sınıflar için `from <modül> import Y`).
* `POST /api/kodsuz/run`  `{nodes, conns, scope:null|number[], root?:number, timeout?:number}` →   (`root` = "şunu çalıştır" denen düğüm; örneği olan sınıf kartı da bu durumda çalışır)
```
{ ok:true, ms, code,
  values:{ "<handleKey>": V },            // hesaplanan çıkış tutamaçları + giriş tutamaçlarına gelen etkin değer
  fns:{ "<fnId>": { err:null|{line,msg}, args:[V], ret:V, lines:{ "<lineId>": L } } },
  objs:{ "<nodeId>": V },                  // cls tekil örneği ve inst nesneleri (değerleri)
  errs:[ {node:number, title:string, msg:string} ],  // Sonuç panelindeki hata satırları
  stdout:string }                                  // kullanıcı kodunun print çıktısı (son 4000 karakter; isteğe bağlı gösterilir)
L = {k:'a',name,val} | {k:'r',val} | {k:'x',val} | {k:'c',val:bool} | {k:'l',n:number} | {k:'e',msg}
```
  `scope` = yalnız bu düğüm kimlikleri hesaplanır (arayüz "seçileni çalıştır" için `upstream` kümesini gönderir; `null` = hepsi).
  Hata durumu: `{ok:false, msg}` (zaman aşımı, sunucu hatası).
* `POST /api/kodsuz/line`  `{nodes, conns, fn:number, line:number /*dizin*/}` → `{ok:true,val:V}` | `{ok:false,msg}` — tek satırı, kendinden önceki satırlar
  **hata/return'ler yok sayılarak** (tolerant) yeniden oynatıp çalıştırır (artifact'teki `lineRun`).

### Değer kodlaması V (JSON)
`null` `true/false` sayı metin · liste → dizi · tuple `{"$t":[...]}` · sözlük `{"$d":[[k,v],...]}` · ondalık ve tamsayı değerli (`2.0`) `{"$f":"2.0"}` (nan/inf de) ·
nesne `{"$o":"Sinif","a":{ad:V}}` · tensör/ndarray `{"$x":"tensor","shape":[...],"dtype":"float32","v":<ilk ~64 değer, ham liste>}` ·
başka her şey `{"$r":"repr(...)" }`. Uzun listeler 200 öğede kesilir (`"$n":gerçekUzunluk` ek alanıyla `{"$l":[...],"$n":N}`).

## 3. Çalıştırma anlamı (artifact'teki `mkCtx/runFn` ile aynı; ifadeler gerçek Python)
* Sınıf kartı = tanım + tek "tekil örnek" (girdileri kablodan, yoksa varsayılandan; `__init__` gövdesi çalışır). `inst` düğümü = ayrı örnek (kendi girdileri).
* Fonksiyon "kendi çalışması": parametreler kablodan (yoksa varsayılan/`None`), `n:` iç kablosu sınıfın girdisini verir; metotsa `self` = sınıf tekil örneği.
* Satır = gerçek Python satırı (girinti `ind` × 4 boşluk). Blok satırları Python'a çevrilir (`v = a * b`, `v = fonk(args)`, `v = Sinif(kw)`).
* Hata: ilk hatada fonksiyon durur; `fns[id].err = {line (1 tabanlı), msg ("TypeError: ...")}`, ilgili satırın `L = {k:'e'}`.
* Sonsuz döngüye karşı zaman aşımı (varsayılan 20 sn); çalıştırıcı ayrı süreç.
* Sonuçlar yalnız `run` ile hesaplanır (arayüz her düzenlemede çalıştırmaz); düzenleme sonrası değerler "eski" olarak soluk gösterilir.

## 4. Sunucu notları (arayüzün bilmesi gerekenler)
* Örneği (`inst`) olan ve örnek düğümleri dışında hiçbir şeye bağlanmayan sınıf kartının "tekil örneği" çalıştırmada **üretilmez** (değer/hata yok);
  kullanıcı o sınıfı/metodunu açıkça çalıştırınca (`root`) üretilir.
* Bağlanmamış fonksiyon parametresi `None`, bağlanmamış girdisi varsayılansız kullanıcı sınıfı girdisi `None` geçer (hazır sınıflarda atlanır, Python kendi hatasını verir).
* Tensör değerinde `v` düz sayı listesidir (ilk 64 değer, satır-öncelikli); `shape` tam şekildir. Sonsuz/NaN `{"$f":"nan"}`.
* Çalıştırma kendi sürecinde; çıktı büyükse (`values` binlerce anahtar) arayüz yalnız gördüğü tutamaçları kullanır.
