// Gruplar: seçili kartları saran başlıklı, renkli çerçeve. Başlığından sürüklenince üyeleri birlikte taşınır; kartlar tek tek de taşınabilir
// (çerçeve üyelerine göre kendini yeniden ölçer). Koda etkisi yoktur, yalnız tuvali düzenler.
// Bir grubun üyeleri ya tuvaldeki üst düzey kartlardır ya da aynı sınıfın içindeki fonksiyon kartları (`parent`: o sınıf; çerçeve sınıfın alanında çizilir).
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { nodeById } from './engine.ts'
import { ColorPop } from './parts.tsx'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'

const PAD = 14, HEAD = 28   // çerçevenin kartlardan taşma payı ve başlık yüksekliği (kodsuz.css .mm-grph ile aynı)

export function Groups({ parent }: { parent?: number }) {
  const { s, st, R } = useK()
  const [edit, setEdit] = useState<number | null>(null)   // başlığı/açıklaması düzenlenen grup (çift tıkla)
  const [col, setCol] = useState<number | null>(null)    // renk seçicisi açık grup
  return (
    <>
      {s.groups.map((gr) => {
        const ms = gr.ids.map((i) => nodeById(s.nodes, i)).filter((m) => !!m && R[m.id] && (m.t === 'fn' && m.parent != null ? m.parent : undefined) === parent)
        if (!ms.length) return null
        // sınıfın içindeki grup: fonksiyon kartlarının konumu sınıfın alanına göredir
        const rs = ms.map((m) => (parent === undefined ? R[m!.id] : { x: m!.x, y: m!.y, w: R[m!.id].w, h: R[m!.id].h }))
        const x0 = Math.min(...rs.map((r) => r.x)) - PAD, y0 = Math.min(...rs.map((r) => r.y)) - PAD - HEAD - 8   // kartların üstündeki dosya sekmesi için pay
        const x1 = Math.max(...rs.map((r) => r.x + r.w)) + PAD, y1 = Math.max(...rs.map((r) => r.y + r.h)) + PAD
        const on = edit === gr.id
        const keys = (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') setEdit(null) }
        return (
          <div key={gr.id} className={'mm-grp' + (col === gr.id ? ' top' : '')} style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0, '--accent': gr.color } as CSSProperties}>
            <div className="mm-grph" title={on ? undefined : 'Sürükle: grubu taşı · çift tıkla: başlığı ve açıklamayı düzenle'}
              onMouseDown={(e) => st.groupDown(gr.id, e)} onDoubleClick={(e) => { e.stopPropagation(); if (!(e.target as HTMLElement).closest('.mm-add,.mm-dot')) setEdit(gr.id) }}>
              <I n="group" cls="mm-pi" />
              {on ? (
                <>
                  <input className="mm-grpi b" autoFocus value={gr.name} placeholder="başlık" size={Math.max(gr.name.length, 6)} onChange={(e) => st.editGroup(gr.id, { name: e.target.value })} onKeyDown={keys} />
                  <input className="mm-grpi mm-grow" value={gr.desc} placeholder="açıklama" onChange={(e) => st.editGroup(gr.id, { desc: e.target.value })} onKeyDown={keys} />
                  <span className="mm-add" title="Düzenlemeyi bitir (Enter)" onClick={() => setEdit(null)}><I n="check" />tamam</span>
                </>
              ) : (
                <>
                  <b>{gr.name || 'Grup'}</b>
                  <span className="mm-grpd mm-grow" title={gr.desc}>{gr.desc}</span>
                </>
              )}
              <span className="mm-dot" title="Rengi değiştir" onClick={() => setCol(col === gr.id ? null : gr.id)} />
              <span className="mm-add" title="Grubu çöz: kartlar yerinde kalır" onClick={() => st.ungroup(gr.id)}><I n="x" />çöz</span>
            </div>
            {col === gr.id && <ColorPop value={gr.color} onPick={(c, done) => { st.editGroup(gr.id, { color: c }); if (done) setCol(null) }} />}
          </div>
        )
      })}
    </>
  )
}
