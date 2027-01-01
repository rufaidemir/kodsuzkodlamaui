import { useEffect, useState } from 'react'
import { fetchFilePreview, fileRawUrl } from './api.ts'
import { fsize } from './Bar.tsx'
import { keyName, nodeById, pretty, prettyJson } from './engine.ts'
import { I } from './icons.tsx'
import { CardShell, Hnd } from './parts.tsx'
import type { FilePreview, ViewNode } from './types.ts'
import { useK } from './ctx.tsx'

/** Dosya yolu olabilecek değer: tek satır, uzantılı. Gerçekten dosya olup olmadığına sunucu bakar. */
const PATHLIKE = /^[^\n*?"<>|]{1,260}\.[A-Za-z0-9]{1,8}$/

/** Görüntüleyici kartı: soldaki tutamaca bağlanan çıktının değeri (tam haliyle). Değer proje içindeki bir dosyanın yoluysa dosyanın kendisi
 * gösterilir: resimse resim, değilse metnin başı. Sözlük / liste değerleri ve JSON metni (dosya dahil; .jsonl satır satır) girintili yazılır. Metin girdisinin değeri çalıştırmadan da bilinir (veri dosyasına bakmak için ▶ gerekmez). */
export function ViewCard({ n }: { n: ViewNode }) {
  const { s, st, g, run } = useK()
  const c = s.conns.find((x) => x.to === n.id + '|v')
  const from = c ? nodeById(s.nodes, Number(c.from.split('|')[0])) : undefined
  const fixed = from && from.t === 'inp' && from.kind === 'text' ? from.value : undefined
  const val = fixed !== undefined ? fixed : c && run.has(c.from) ? run.val(c.from) : undefined
  const path = typeof val === 'string' && PATHLIKE.test(val) ? val : null
  const root = s.proj ? s.proj.root : null
  const [file, setFile] = useState<FilePreview | null>(null)
  useEffect(() => {
    let live = true
    if (!path || !root) { setFile(null); return }
    void fetchFilePreview(root, path).then((r) => { if (live) setFile(r.ok ? r : null) })
    return () => { live = false }
  }, [path, root, run.resp])   // her çalıştırmadan sonra yeniden bakılır: dosya yeniden üretilmiş olabilir
  const shown = file && file.path === path ? file : null
  const err = from && from.t === 'fn' && fixed === undefined ? run.fn(from.id).err : null   // kaynak fonksiyon hata verdiyse değer yerine hata
  const text = !c ? 'Bir çıktıyı soldaki tutamaca bağla' : err ? 'Hata: ' + err.msg : val === undefined ? '▶ çalıştırınca değer burada görünür'
    : shown && !shown.image ? (shown.binary ? 'İkili dosya: metin olarak gösterilemiyor' : prettyJson(shown.text) ?? shown.text)
      : typeof val === 'string' ? prettyJson(val) ?? (fixed !== undefined ? fixed : pretty(val)) : pretty(val)   // JSON metni ve yapılı değerler girintili
  return (
    <CardShell n={n} icon="eye" ph="goruntule" runTitle="Bağlı değeri hesapla ve göster">
      <div className="mm-desc">Görüntüleyici{c ? ' · ' + keyName(c.from, g) : ''}</div>
      <div className="mm-row">
        <Hnd nid={n.id} hid="v" type="*" dir="in" title="Değeri görülecek çıktıyı buraya bağla" />
        <I n={shown ? (shown.image ? 'image' : 'file') : 'eye'} cls="mm-pi" />
        <span className="mm-vinfo" title={shown ? shown.path : undefined}>
          {shown ? shown.path + ' · ' + fsize(shown.size) + (!shown.image && shown.cut ? ' · yalnız başı' : '') : 'değer'}
        </span>
        <span className="mm-grow" />
        {val !== undefined && !(shown && shown.image) && <span className="mm-x" title="Kopyala" onClick={(e) => { e.stopPropagation(); st.copy(text) }}><I n="copy" /></span>}
      </div>
      {shown && shown.image && root
        ? <div className="mm-view mm-vimg" onMouseDown={(e) => e.stopPropagation()}><img src={fileRawUrl(root, shown.path, shown.mtime)} alt={shown.path} draggable={false} /></div>
        : <pre className="mm-view" onMouseDown={(e) => e.stopPropagation()}>{text}</pre>}
    </CardShell>
  )
}
