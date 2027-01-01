# Model testleri

Eğitilen modelleri ölçer. Küçük bir dil modeli soruya yazarak cevap veremez; bu yüzden testler modelin **metne verdiği olasılığa** bakar:
doğru seçeneğe yanlışından daha yüksek olasılık veriyor mu? Bu yöntem her boyuttaki modelde çalışır, cevabı ayıklamak ya da hakem model gerekmez.

## Çalıştırma

```
python -m model_test.download                                  # verileri indirir (model_test/data, depoya girmez)
python -m model_test.run --ckpt checkpoints/dimag.pt --tokenizer dbpe.json
python -m model_test.run --ckpt ... --tokenizer ... --limit 100     # hızlı deneme: test başına en çok 100 soru
python -m pytest model_test                                    # ölçüm kodunun kendi testi
```

Sonuç ekrana tablo olarak yazılır ve `model_test/results/<ckpt adı>.json` dosyasına kaydedilir. Koddan: `model_test.run.run_all(model, encode, decode)`.

## Testler

| Test | Ne ölçer | Şans | Veri |
|---|---|---|---|
| `perplexity` | Görmediği Türkçe metni tahmin etme. Farklı tokenizer'lı modelleri **bit/bayt** ile karşılaştır (perplexity sözlük boyutuna bağlıdır). | - | Belebele parçaları (488 parça) ya da `--text` |
| `minimal_pairs` | Dilbilgisi: tek farkı bir hata olan iki cümleden doğrusunu seçme; 16 olgu (uyum, hâl ekleri, edilgen, ...). | %50 | TurBLiMP, 16 × 1000 çift |
| `preference` | Soruya doğru cevabı yanlışından olası bulma. | %50 | `data/pref_pairs.jsonl` (20 çift) |
| `belebele` | Okuduğunu anlama: parça + soru, 4 seçenek. | %25 | Belebele `tur_Latn`, 900 soru |
| `tr_mmlu` | Türkçe sınav bilgisi (KPSS, TUS, ...): 62 bölüm, 5 seçenek. | %20 | TR-MMLU, 6200 soru |
| `generation` | Ürettiği metin kendini tekrarlıyor mu (distinct-1/2, tekrar-3) + örnek çıktılar. | - | `prompts.txt` |

## Sonucu okurken

- **Kısa-kazanır tabanı.** Toplam log-olasılık kısa metni kayırır: hiçbir şey bilmeyen model, çiftlerde "az token'lı olanı" seçer ve %50 almaz.
  `minimal_pairs` ve `preference` bu yüzden `length_baseline` değerini de verir; modelin doğruluğunu şansla değil bununla karşılaştır.
  TurBLiMP'te bazı olgular (edilgen, niceleyici, ada etkileri) neredeyse tümüyle uzunlukla çözülür, bazıları (belirleyici, bağlama) uzunluğa terstir.
- **Bağlama sığmayan metin.** Metin `context_length`'ten uzunsa soldan kırpılır ve sayısı raporlanır. Kısa bağlamlı modelde Belebele parçasının
  başı görülmez; o model için Belebele puanı anlamlı değildir.
- **Çoktan seçmelide iki doğruluk.** `accuracy` toplam log-olasılığa, `accuracy_norm` bayt başına ortalamaya göre seçer (uzun seçeneği cezalandırmaz).
- **`<unk>`.** DBPE'de seyrek token filtresi açıksa (`min_token_count`) farklı kelimeler aynı `<unk>` olur ve kayıp olduğundan düşük çıkar;
  karşılaştırılan modellerde filtre aynı olmalı.
- Küçük modelde `belebele` ve `tr_mmlu` şans düzeyinde kalır; bunlar model büyüdükçe anlam kazanır. İlk bakılacaklar: bit/bayt ve `minimal_pairs`.

## Kaynaklar

| Veri | Kaynak | Lisans |
|---|---|---|
| TurBLiMP | https://github.com/ezgibasar/TurBLiMP (Başar ve ark., EMNLP 2025, arXiv:2506.13487) | CC BY 4.0 |
| Belebele | https://huggingface.co/datasets/facebook/belebele (`tur_Latn`) | CC BY-SA 4.0 |
| TR-MMLU | https://huggingface.co/datasets/alibayram/turkish_mmlu (Bayram, arXiv:2501.00593; magibu.ai'nin kullandığı Türkçe bilgi testi) | CC BY-NC-ND 4.0, kapılı |

TR-MMLU için önce veri seti sayfasında erişim iste (otomatik onay), sonra `hf auth login`; ardından `python -m model_test.download`.
