// Kablolar (SVG), üzerlerindeki değer rozetleri ve tıklayınca açılan değer kartı.
import type { CSSProperties, MouseEvent } from 'react'
import { defColor, fmt, keyName, roundPath, typeName, wirePts } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'

const stop = (e: MouseEvent) => e.stopPropagation()

export function Wires() {
  const { s, st, g, H, run } = useK()
  const wires = s.conns.map((c) => {
    const a = H[c.from], b = H[c.to]; if (!a || !b) return null
    const src = s.nodes.find((x) => x.id === a.node)
    const wsh = run.vis(a.node); const wv = run.val(c.from)
    const full = wsh ? fmt(wv, true) : 'Henüz çalıştırılmadı — üstteki ▶ Çalıştır ile değeri gör.'
    let short = wsh ? fmt(wv) : ''; if (short.length > 16) short = short.slice(0, 15) + '…'; if (short) short = ' · ' + short
    return {
      c, d: roundPath(wirePts(a, b), 7), color: src ? defColor(src) : '#4c6ef5', full, short,
      label: a.type === '*' ? (wsh ? typeName(wv) : 'değer') : a.type, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
    }
  }).filter((w): w is NonNullable<typeof w> => !!w)

  let dwD = '', dwColor = '#4c6ef5'
  if (s.wd && H[s.wd.from]) {
    const a = H[s.wd.from], p = s.wd; const mx = (a.x + p.x) / 2; const src = s.nodes.find((x) => x.id === a.node)
    if (src) dwColor = defColor(src)
    dwD = a.dir === 'out' ? roundPath([[a.x, a.y], [mx, a.y], [mx, p.y], [p.x, p.y]], 7) : roundPath([[p.x, p.y], [mx, p.y], [mx, a.y], [a.x, a.y]], 7)
  }
  const toggle = (id: number) => (e: MouseEvent) => { stop(e); st.set((q) => ({ wireSel: q.wireSel === id ? null : id })) }
  return (
    <>
      <svg className="mm-wires" width="1" height="1">
        <defs><marker id="mAr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9z" fill="context-stroke" /></marker></defs>
        {wires.map((w) => (
          <g key={w.c.id}>
            <path className="mm-wire" stroke={w.color} markerEnd="url(#mAr)" d={w.d} />
            <path className="mm-hit" d={w.d} onClick={toggle(w.c.id)} />
          </g>
        ))}
        <path className="mm-wire" stroke={dwColor} d={dwD} style={{ opacity: 0.8 }} />
      </svg>
      {wires.map((w) => (
        <div key={w.c.id}>
          <span className={'mm-wl' + (s.wireSel === w.c.id ? ' on' : '')} style={{ left: w.mx, top: w.my }} title="Taşınan değeri gör" onClick={toggle(w.c.id)}>{w.label}<b>{w.short}</b></span>
          {s.wireSel === w.c.id && (
            <div className="mm-wp" style={{ left: w.mx, top: w.my + 16 }}>
              <div className="mm-wph"><span>{keyName(w.c.from, g)}</span><I n="arrow" /><span>{keyName(w.c.to, g)}</span><span className="mm-grow" />
                <span className="mm-x" title="Kapat" onClick={(e) => { stop(e); st.set({ wireSel: null }) }}><I n="x" /></span></div>
              <pre className="mm-wpv" title="Tıkla: kopyala" onClick={(e) => { stop(e); st.copy(w.full) }}>{w.full}</pre>
              <div className="mm-wpf"><span className="mm-badge" style={{ cursor: 'default' }}>{w.label}</span><span className="mm-grow" />
                <span className="mm-add" onClick={(e) => { stop(e); st.copy(w.full) }}><I n="copy" />kopyala</span>
                <span className="mm-add" style={{ '--accent': '#e8553d' } as CSSProperties} onClick={(e) => { stop(e); st.snap(); st.set((q) => ({ conns: q.conns.filter((x) => x.id !== w.c.id), wireSel: null })) }}><I n="trash" />kabloyu sil</span></div>
            </div>
          )}
        </div>
      ))}
    </>
  )
}

