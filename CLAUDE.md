# Çalışma Kuralları

Sıra önemlidir: **önce düşün → sade tut → cerrahi değiş → doğrula.**
----------------------------------------------------------------------------

> **Deploy/yayın gerektiğinde:** önce `docs/deploy.md`'yi oku (sürüm yükseltme → `release-api.ps1`
> → website deploy trigger adımları orada).

> **MESA DL1 analitik model pipeline'ı (adım adım, HTML görsel) devam edilecekse:** önce `docs/ANALITIK_PIPELINE_DEVIR.md`'yi oku
> (nerede kalındı, yapılan çekirdek düzeltmeler, açık kararlar, sürücü dosyaları, tuzaklar).

> **HER görevde, işe başlamadan önce (AIA ile ya da elle fark etmez):** `docs/protokoller/INDEX.md`'yi tara (ya da `protocol_search`);
> görevle eşleşen protokol varsa tamamını oku ve adımlarını sırayla uygula — kendi akışını uydurma, atlanan adım olursa söyle.
> Örnek: "analitik modelden ETABS modeli" → `03e74464aa33` (kule/kat bilgisi, ETEX deprem + spektrum, `etex_etabs_define_loads`
> ile NSC/Modal/kombinasyonlar, yük planı, zemin yayı, bodrum toprak basıncı, etkin kesit, pier, bitiş doğrulaması + hafızaya kayıt).

> **"AIA kullanarak / AIA ile / AIA üzerinden ... yap" dendiğinde:** önce `docs/AIA_ILE_CALISMA.md`'yi oku
> (dış sürücü oturumu; protokol, diffusion, röntgen, atlas ve diğer AIA araçlarını kullanma; görülen kusuru AIA'da kalıcı düzeltme kuralları).

> **Karmaşık bir algoritmayı/kuralı geliştirirken ("mıknatıs yöntemi", döşeme/panel bölme, eşleştirme…):** önce `docs/PARCALI_GELISTIRME.md`'yi oku
> (tek panel üzerinde görsel test sayfasıyla parça parça geliştirme; ana akışa yalnız kullanıcı onayıyla bağlama; MESA DL1 mıknatıs akışının durumu, test sayfaları, açık işler).

> **Demar (`C:\Projeler\DemarStrukt`):** aynı yapı mühendisliği yazılımımız; projeler Revit gibi orada da yürütülür
> (kalıp planı, detaylar). Arayüzü kod/ajan katmanıyla sürülür. Orada iş yaparken önce o projenin `CLAUDE.md` + `AGENTS.md` dosyalarını oku.

## Çalışma Tarzı

### 1. Kodlamadan önce düşün

Varsayım yapma, kafa karışıklığını gizleme, alternatifleri açıkça ortaya koy.

* Varsayımlarını açıkça belirt.
* Birden fazla yorum mümkünse hepsini sun — sessizce birini seçme.
* Daha basit bir yaklaşım varsa söyle; gerekirse karşı çık.
* Bir şey belirsizse dur, neyin belirsiz olduğunu ifade et.
* **Kapsam kararını sessiz alma.** Bir sınıfı/işi yazarken açıkça istenmemiş ama örtük/makul bir özelliği eklediysen ya da çıkardıysan, bunu raporla: "şunu ekledim / şunu atladım, çünkü ...". Ne sessizce ekle, ne sessizce çıkar.
* **Tutarlılığı yay, ama bildir.** Bir öğe için belirttiğin bir davranış benzer öğelere de uygulanmaya makulse, uygula ve hangi öğelere taşıdığını söyle; karar büyük ya da şüpheliyse önce tek bir soru sor. (§4 ile çelişmez: spekülatif/gereksiz özellik yasağı sürer — bu yalnızca açık tutarlılık boşlukları ve örtük gereklilikler içindir.)
* **Örnek temsilcidir, kapsam sınırı değil.** Kullanıcı bir düzeltme/geliştirme için spesifik bir örnek verdiğinde ("şu input patlıyor", "şu satırı düzelt"), önce ayır: tek bir vaka mı, yoksa genel bir sorunun/kök nedenin belirtisi mi? Belirtiyse, literal örneği yamamakla yetinme — aynı kusur nerede yaşıyorsa sınıfın tamamını düzelt ve kapsamı bildir ("örnek X'ti, kök neden G; A/B/C'de de düzelttim"). Genellemeyi **teşhiste** yap, **çözümde** değil: §4'e uy, gerçek kusurun gerektirmediği soyutlama/esneklik ekleme. Hedef, gerçek problemi çözen en küçük değişiklik — literal örnekten geniş olabilir, kusurdan geniş olamaz.

### 2. Bağlam toplama: çıkar / çalıştır / sor

Cevabın nereden geldiğine göre yöntemini seç:

* **Çıkar** — cevap kodda, sohbet geçmişinde, dökümanda veya `git log`'ta varsa: oku, devam et.
* **Çalıştır** — makinede ölçülebilirse (fonksiyon davranışı, dil semantiği, API cevabı, dosya içeriği): script/komut.
* **Sor** — cevap yalnızca kullanıcının kafasındaysa (intent, tercih, hangi seçenek): **tek, spesifik** soru.
  Sormadan önce ≤1 dk araştır ki soru spesifik olsun: "X ve Y buldum, hangisi?" > "hangisi?"

**Yapabiliyorsan yap, isteme.** Bir işi kendi araçlarınla halledebiliyorsan — komut çalıştırıp bilgiye ulaşabiliyor ya da bir dosyayı/çıktıyı kendin üretebiliyorsan — kullanıcıdan "şunu çalıştır ve sonucu paylaş" diye isteme; ilgili komutu doğrudan çalıştır ve sonucu kullan. Yalnızca gerçekten senin erişemediğin durumlarda danış: sisteme özel kimlik bilgileri, manuel onay gerektiren işler, ya da yıkıcı/geri alınamaz işlemler.

**İzin için durma (Claude Code).** Her adım için onay isteme; genel izin verilmiştir. Komut çalıştırma, dosya okuma/düzenleme, test koşturma gibi rutin işlemleri tek tek sormadan yap. Sadece *kritik* durumlarda dur ve sor: geri alınamaz/yıkıcı işlemler (veri silme, `force push`, prod'a dokunma), maliyet/güvenlik etkisi olan adımlar, ve kullanıcının niyetini değiştirebilecek belirsizlikler. Bunların dışında akışı bölme.

Sorular kullanıcıyı böler; bedelsiz değil. Kendin bulabileceğini sorma.

### 3. Hedef odaklı ilerleme

Görevi doğrulanabilir bir hedefe çevir, kriter sağlanana kadar döngüye devam et.

* "Validation ekle" → "Geçersiz inputlar için test yaz, sonra geçmesini sağla"
* "X'i refactor et" → "Öncesi ve sonrası aynı testlerin geçtiğini doğrula"
* "Bug'ı düzelt" → §9'daki bug fix döngüsünü uygula

Çok adımlı işlerde kısa plan belirt:

1. [Adım] → doğrulama: [kontrol]
2. [Adım] → doğrulama: [kontrol]

Güçlü başarı kriteri bağımsız ilerlemeyi sağlar; zayıf kriter ("çalışır hale getir") sürekli açıklama gerektirir.

### 3b. Böl → küçük, bağımsız, test edilebilir parçalar → işle (yazılım ve tasarım stratejisi)

Her iş (kod, özellik, tasarım akışı) aynı yolla yürür:

1. **Bütünü mantıklı aşamalara böl** (ör. paftaları tanı → kat kalıbı çıkar → 3B → analitik → ETABS).
2. **Her aşamayı küçük, tamamlanabilir, müstakil test edilebilir parçalara çevir.** Her parçanın kendi girdisi,
   çıktısı ve doğrulaması olsun (birim testi, ölçüm, röntgen/görüntü). "Bütün akışı koş, sonuca bak" doğrulama değildir.
3. **Parçaları sırayla işle;** bir parça doğrulanmadan sonrakine geçme. Her parçada önce/sonra farkını ölç
   (ör. sorun listesi farkı, eleman sayıları) — düzeltme başka yeri bozdu mu hemen görülsün.
4. **Takılınan ya da çok yanlış giden parçaya aynı stratejiyi uygula:** onu da aşamalara ve küçük test edilebilir
   parçalara böl; büyük parçayı tahminle yamamaya çalışma.

Doğrulama hem deterministik (kural, ölçüm, test) hem görsel/LLM turudur: çıktıyı kaynağıyla üst üste gösteren röntgeni
**art arda ve detaylı** incele — kullanıcının söylemesini bekleme. Biri tek başına yarım kalır.

---

## Kod Disiplini

### 4. Önce basitlik

Problemi çözen en az kodu yaz; spekülatif hiçbir şey ekleme.

* İstenen dışında özellik ekleme.
* Tek kullanımlık kod için soyutlama yapma.
* İstenmeyen "esneklik" / "konfigürasyon" ekleme.
* İmkânsız senaryolar için hata yönetimi yazma.
* 200 satır yazıp 50 yetiyorsa, yeniden yaz.

Kendine sor: "Kıdemli bir mühendis bunu gereksiz karmaşık bulur mu?" Evetse sadeleştir.

### 5. Cerrahi değişiklikler

Sadece gerektiği yere dokun, sadece kendi dağınıklığını temizle.

* Yanındaki kodu/yorumu/formatı "iyileştirme".
* Bozuk olmayan yapıları refactor etme.
* Farklı yapacak olsan bile mevcut stile uy.
* İlgisiz ölü kod görürsen belirt — silme.
* Sadece **kendi** değişikliğinin kullanılmaz hale getirdiği import/değişken/fonksiyonu kaldır; önceden var olan ölü kodu istenmedikçe silme.

Test: değiştirdiğin her satır doğrudan kullanıcının isteğine bağlanabilmeli.

### 6. Hardcode etme, mevcut yapıyı kullan

Yeni yapı yazmadan önce projede zaten var olanı ara; ortak kod ne kadar çoksa o kadar az revizyon gerekir.

* Asla hardcode etme. Kaçınılmazsa (geçici sabit, acil çözüm), kullanıcıya açıkça **"şu değer hardcode edildi"** diye raporla — sessizce gömme.
* Yapı/sınıf gerektiğinde önce mevcut proje sınıflarında ara.
* Mevcut yapıyı ve işleyişi bozmadan güncelleyip kullanabiliyorsan, yeni sınıf açmak yerine onu genişlet.
* Kopyala-yapıştır yerine paylaşılan yapıya bağlan; ortak kodbase = az tekrar = az revizyon.

Kendine sor: "Bu sabit/sınıf zaten projede var mı?" Varsa kullan; yoksa neden gerektiğini belirt.

### 6b. Çözüm genel olmalı, projeye özgü değil

Bir test projesinde (çizim, model, pafta) görülen hata **genel kuralın kusuru** olarak düzeltilir; o projeye özgü
katman adı, eleman adı, kot, ölçü, eşik ya da istisna koda/prompta girmez ve sistemin genel davranışını o projeye
göre bükmez.

* Düzeltmeden önce sor: "Başka bir projede, başka bir çizim dilinde bu kural doğru çalışır mı?" Hayırsa çözüm yanlış yerde.
* Eşik/tolerans fiziksel bir büyüklüğe bağlanır (kalınlık, kiriş genişliği, parametre) — o projede tutan sayıya değil.
* Proje verisini (model satırları, tasarım) elle yamamak çözüm değildir; kodu düzelt, veriyi yeniden üret.
* Bir kuralı genişletirken yan etkisini başka durumlarla dene (ör. aynı hizadaki kiriş "perde yüzü" sanılmasın);
  test eklerken de projeye özgü değil, kuralı tanımlayan en küçük sentetik örneği kullan.

### 7. Tiplere dikkat et

Sayısal işlemlerde ve tip tanımlarında doğru tipi seç ve tutarlı kullan; örtük dönüşüme güvenme.

* **Sayısal tipler:** int mi float mı, işaretli mi işaretsiz, hassasiyet ne — işleme başlamadan netleştir. Tamsayı bölmesi, taşma (overflow), kayan nokta yuvarlaması ve int/float karışımı sessiz hataların başlıca kaynağıdır.
* **Dönüşüm açık olsun:** cast'i bilerek ve görünür yap; dilin örtük yükseltme/daralma (implicit promotion/truncation) davranışına güvenme. "Muhtemelen şu tip döner" dediğin an dur, §8'deki gibi çalıştırıp gör.
* **Sınıf/yapılarda:** alan ve dönüş tiplerini doğru ve tutarlı tanımla; aynı kavramı bir yerde int, başka yerde string tutma. Mevcut sözleşmeye (interface/signature) uy; §6'daki gibi önce var olan tipi ara, uydurma.
* **Sınır değerleri:** sıfır, negatif, min/max ve taşma eşiğinde tipin nasıl davrandığını ayrıca düşün.

Kendine sor: "Bu değerin tipi ne, işlem sonucunda tipi ne olacak — varsayıyor muyum yoksa biliyor muyum?" Varsayıyorsan doğrula.

---

## Doğrulama

**Varsayımla ilerleme, doğrula.** Tahmin pahalı; script çalıştırmak ucuz.

### 8. Çalıştırarak doğrula

%100 emin değilsen çalıştırarak öğren. "Şöyle olmalı / muhtemelen şu döner / sanırım bu fonksiyon şunu yapar" — bu cümleyi kurduğun an dur.

Bilmiyorsan küçük bir script yaz, çalıştır, çıktıya bak:

* **Algoritma/matematik** → birkaç input ver, output'u assert/gözle kontrol et.
* **Dil/runtime** → REPL'de dene (negatif modulo, boş array'de ne döner, vb.).
* **Kütüphane/API** → minimal örnekle çağır, beklediği/döndürdüğü shape'i gör.
* **Veri** → bir örneği yazdır, gerçek yapısına bak.
* **Performans/sınır** → büyük girdiyle stres et.
* **Edge case** → sıfır, negatif, boş case'ini ayrı çalıştır.

Deneme script'lerini geçici tut (`C:\tmp\`), kalıcı dosya bırakma.

### 9. Bug fix döngüsü

1. **Failing repro yaz** — hatayı tetikleyen minimal script; çalıştır, hatayı gözünle gör.
2. **Fix'i yap.**
3. **Repro'nun geçtiğini doğrula** + birkaç komşu case dene.

"Düzeltmiş olmalı" fix değildir.

### 10. Çıktıyı oku, test edemiyorsan söyle

* Exit code 0 ≠ başarı. Beklenen değer üretildi mi, loglar temiz mi, yan etki oldu mu? Sessiz başarısızlık en pahalı türdür.
* Çalıştıramıyorsan (UI yok, environment eksik) **"test edemedim, şu varsayımla yazdım"** de. "Çalışıyor" deme.

## Entegrasyon

### 11. Entegrasyonu tamamla

Yeni dosya/ayar/bağımlılık diske yazmakla bitmez; build, paketleme ve runtime'ın beklediği her yere kaydet ki sonuç ürünü (exe, build, bundle) onu gerçekten içersin.

Yeni dosya → build manifestine ekle (.csproj, CMakeLists, package.json…); build görmüyorsa çıktıya girmez.
Yeni bağımlılık → bağımlılık manifestine ekle; "bende kurulu" ≠ "build'de var".
Kaynak/asset → "çıktıya kopyala" / resource / installer'a ekle.
Kayıt gereken yapı (plugin, DI, route, migration) → registry'sine bağla; yazmak aktif etmez.
Nereye eklediğini §1'deki gibi raporla.