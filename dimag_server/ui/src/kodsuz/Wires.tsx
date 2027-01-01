// Kablolar (SVG), üzerlerindeki değer rozetleri ve tıklayınca açılan değer kartı.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { defColor, fmt, keyName, relWires, roundPath, typeName, wirePts } from './engine.ts'
import type { RelWire } from './engine.ts'

const REL_KIND: Record<RelWire['kind'], string> = { param: 'parametre', call: 'çağrı', write: 'yazma' }
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'

const stop = (e: MouseEvent) => e.stopPropagation()
/** Kablonun tıklama şeridi kartların üstünde durur: tam altında bir kart düğmesi (göz, tür, sil, tutamaç, giriş kutusu) varsa tıklama ona geçer. */
const BTN = '.mm-x,.mm-badge,.mm-add,.mm-h,input,textarea,select,button'
/** Kablo çiziminin altından geçtiği (maskelendiği) kart düğmeleri; tutamaçlar hariç: kablo onlarda biter. */
const CUT = '.mm-x,.mm-badge,.mm-add'
/** Sınıf kartının alt paneli (çıktılar başlığı + özellik satırları): ilişki çizgileri seçili değilken bunun altında kalır. */
const PANEL = '.mm-card>.mm-row,.mm-card>.mm-sech'
const FAR = 100000   // maske alanının yarı kenarı (tuval birimi): kablolar bunun dışına çıkmaz
const pass = (e: MouseEvent): boolean => {
  const top = document.elementsFromPoint(e.clientX, e.clientY).find((x) => !x.closest('.mm-wires'))
  const t = top?.closest<HTMLElement>(BTN); if (!t) return false
  e.stopPropagation(); t.click(); if (t.matches('input,textarea,select')) t.focus()
  return true
}

export function Wires() {
  const { s, st, g, H, R, run } = useK()
  const rel = useMemo(() => relWires(g, H, R), [s.nodes])   // eslint-disable-line react-hooks/exhaustive-deps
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
  // ilişki çizgisi: tıklanınca seçilir, taşıdığı değer (çalıştırıldıysa) gösterilir
  const [relSel, setRelSel] = useState<string | null>(null)
  const rs = rel.find((w) => w.key === relSel)
  // seçili kartla ilgili çizgiler öne çıkar (adlarıyla), diğerleri soluklaşır: hangi çizginin nereye gittiği karışmasın
  const focus = s.sels.length ? null : s.sel
  const near = (w: RelWire) => w.key === relSel || (focus !== null && (w.a === focus || w.b === focus))
  const anyNear = rel.some(near)
  const relVal = (w: RelWire) => {
    const v = w.val
    if (v.k === 'key') return v.keys.map((k) => run.val(k)).find((x) => x !== undefined)
    const rec = run.vis(v.fid) ? run.resp?.fns[v.fid] : undefined   // kayıt yoksa metot bu çalıştırmada çağrılmadı
    return !rec ? undefined : v.k === 'ret' ? rec.ret : rec.args[v.i]
  }
  const rv = rs ? relVal(rs) : undefined
  const rfull = rv === undefined ? 'Değer yok — ▶ Çalıştır ile bu metot çağrılınca burada görünür.' : fmt(rv, true)
  // kablolar kart düğmelerinin (göz, tür, sil, ekle) altından geçer: düğmelerin yeri ölçülür, kablo çizimi oralarda maskelenir
  const svg = useRef<SVGSVGElement>(null)
  const [cuts, setCuts] = useState('')
  useLayoutEffect(() => {
    const m = svg.current?.getScreenCTM(); if (!m) return
    const r1 = (x: number) => Math.round(x * 2) / 2
    const rects = (sel: string) => [...svg.current!.parentElement!.querySelectorAll(sel)].map((el) => el.getBoundingClientRect()).filter((b) => b.width)
      .map((b) => [r1((b.left - m.e) / m.a), r1((b.top - m.f) / m.d), r1(b.width / m.a), r1(b.height / m.d)].join(' ')).join(',')
    const k = rects('.mm-card :is(' + CUT + ')') + ';' + rects(PANEL); if (k !== cuts) setCuts(k)
  })
  const [cutB, cutP] = cuts.split(';').map((q) => (q ? q.split(',').map((c) => c.split(' ').map(Number)) : []))
  const mask = (id: string, list: number[][]) => (
    <mask id={id} maskUnits="userSpaceOnUse" x={-FAR} y={-FAR} width={2 * FAR} height={2 * FAR}>
      <rect x={-FAR} y={-FAR} width={2 * FAR} height={2 * FAR} fill="#fff" />
      {list.map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} rx="4" fill="#000" />)}
    </mask>
  )
  const relHit = (w: RelWire) => (e: MouseEvent) => {
    if (pass(e)) return
    if (!near(w) && document.elementsFromPoint(e.clientX, e.clientY).find((x) => !x.closest('.mm-wires'))?.closest(PANEL)) return   // panelin altında, görünmüyor
    stop(e); setRelSel(relSel === w.key ? null : w.key)
  }
  const toggle = (id: number) => (e: MouseEvent) => { if (pass(e)) return; stop(e); st.set((q) => ({ wireSel: q.wireSel === id ? null : id })) }
  return (
    <>
      <svg ref={svg} className="mm-wires" width="1" height="1">
        <defs><marker id="mAr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9z" fill="context-stroke" /></marker></defs>
        {mask('mmCut', cutB)}{mask('mmCutP', [...cutB, ...(cutP ?? [])])}
        <g mask="url(#mmCutP)">
        {rel.filter((w) => !near(w)).map((w) => (
          <g key={w.key}>
            <path className={'mm-rel ' + w.kind + (anyNear ? ' dim' : '')} d={w.d} />
            <path className="mm-hit" d={w.d} onClick={relHit(w)}><title>{w.from + ' → ' + w.to}</title></path>
          </g>
        ))}
        </g>
        <g mask="url(#mmCut)">
        {rel.filter(near).map((w) => (
          <g key={w.key}>
            <path className={'mm-rel ' + w.kind + ' on'} d={w.d} />
            <path className="mm-hit" d={w.d} onClick={relHit(w)}><title>{w.from + ' → ' + w.to}</title></path>
          </g>
        ))}
        {wires.map((w) => (
          <g key={w.c.id}>
            <path className="mm-wire" stroke={w.color} markerEnd="url(#mAr)" d={w.d} />
            <path className="mm-hit" d={w.d} onClick={toggle(w.c.id)} />
          </g>
        ))}
        </g>
        <path className="mm-wire" stroke={dwColor} d={dwD} style={{ opacity: 0.8 }} />
      </svg>
      {rel.filter(near).map((w) => (
        <span key={w.key} className={'mm-rl ' + w.kind} style={{ left: w.mx, top: w.my }} title={w.from + ' → ' + w.to}
          onClick={(e) => { stop(e); setRelSel(relSel === w.key ? null : w.key) }}>{w.label}</span>
      ))}
      {rs && (
        <div className="mm-wp" style={{ left: rs.mx, top: rs.my + 12 }}>
          <div className="mm-wph"><span>{rs.from}</span><I n="arrow" /><span>{rs.to}</span><span className="mm-grow" />
            <span className="mm-x" title="Kapat" onClick={(e) => { stop(e); setRelSel(null) }}><I n="x" /></span></div>
          <pre className="mm-wpv" title="Tıkla: kopyala" onClick={(e) => { stop(e); st.copy(rfull) }}>{rfull}</pre>
          <div className="mm-wpf"><span className="mm-badge" style={{ cursor: 'default' }}>{REL_KIND[rs.kind]}</span><span className="mm-grow" />
            <span className="mm-add" onClick={(e) => { stop(e); st.copy(rfull) }}><I n="copy" />kopyala</span></div>
        </div>
      )}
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

