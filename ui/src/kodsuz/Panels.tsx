// Sağ paneller: Python kodu (sunucudan) ve Sonuç (değerler + hatalar).
import type { CSSProperties } from 'react'
import { errText } from './FnCard.tsx'
import { fmt, isCls, isFn, isInp, isInst, nodeById, nodeKey } from './engine.ts'
import { useK } from './ctx.tsx'
import type { K } from './ctx.tsx'
import { I } from './icons.tsx'

interface Row { title: string; text: string; isErr: boolean }

function buildRows(k: K): Row[] {
  const { s, g, run } = k; const resp = run.resp; const rows: Row[] = []
  if (!resp) return rows
  const errsOf = (id: number) => resp.errs.filter((e) => e.node === id)
  const hidden: Record<number, true> = {}   // örnekleri olan ama kendine bağlı kablosu olmayan sınıflar: tekil örnek sonucu gizlenir
  s.nodes.forEach((c) => {
    if (!isCls(c)) return
    const ids = [c.id].concat(s.nodes.filter((x) => isFn(x) && x.parent === c.id).map((x) => x.id))
    const live = s.conns.some((cn) => {
      const a = nodeKey(cn.from), b = nodeKey(cn.to); const ia = ids.includes(a), ib = ids.includes(b)
      if (!ia && !ib) return false
      const on = nodeById(s.nodes, ia ? b : a)
      return !(on && on.t === 'inst') && !(ia && ib)
    })
    if (!live && s.nodes.some((m) => isInst(m) && m.cls === c.id)) hidden[c.id] = true
  })
  const used = new Set<number>()
  s.nodes.forEach((n) => {
    if (!run.vis(n.id)) return
    if (isFn(n) && n.parent && hidden[n.parent]) return
    if (isCls(n) && hidden[n.id]) return
    const es = errsOf(n.id); used.add(n.id)
    es.forEach((e) => rows.push({ title: e.title, text: e.msg, isErr: true }))
    if (isInp(n)) rows.push({ title: n.name, text: fmt(run.val(n.id + '|o'), true), isErr: false })
    else if (isCls(n) || isInst(n)) { if (!es.length && String(n.id) in resp.objs) rows.push({ title: n.name, text: fmt(resp.objs[n.id], true), isErr: false }) }
    else if (isFn(n) && !n.init) {
      const rec = run.fn(n.id)
      if (rec.err) { if (!es.length) rows.push({ title: n.name + (rec.err.line ? ' · satır ' + rec.err.line : ''), text: errText(n, rec, g.nodes), isErr: true }) }
      else rows.push({ title: n.name + '()', text: fmt(rec.ret, true), isErr: false })
    }
  })
  resp.errs.forEach((e) => { if (!used.has(e.node)) rows.push({ title: e.title, text: e.msg, isErr: true }) })
  return rows
}

export function CodePanel() {
  const { s } = useK()
  return (
    <div className="mm-panel mm-codep">
      <div className="mm-ph"><I n="code" style={{ color: '#4c6ef5' }} />Kod<span className="mm-grow" />
        <span style={{ fontSize: '.64rem', fontWeight: 500, color: 'var(--bs-secondary-color)' }}>Python · canlı</span></div>
      <pre className="mm-code">{s.code || '# sınıf, fonksiyon ya da girdi ekle'}</pre>
    </div>
  )
}

export function ResultPanel() {
  const k = useK(); const { s, st, run } = k
  const rows = buildRows(k)
  if (s.runErr) rows.unshift({ title: 'Sunucu', text: s.runErr, isErr: true })
  const selNode = nodeById(s.nodes, s.sel)
  const hint = s.running ? 'Çalışıyor…' : run.active
    ? (run.stale ? '⚠ Değişiklik var — değerler eski, yeniden çalıştır'
      : s.ran?.root === 'all' ? 'Tüm tuval çalıştırıldı' : (selNode ? selNode.name + ' ve bağlı olduğu öğeler çalıştırıldı' : 'Seçili öğe çalıştırıldı'))
    : '▶ Çalıştır ile değerleri gör'
  return (
    <div className="mm-panel mm-resp">
      <div className="mm-ph"><I n="play" style={{ color: '#2f9e44' }} />Sonuç
        <span className="mm-chipv" style={{ '--accent': '#e8553d' } as CSSProperties} title="Hata sayısı">{rows.filter((r) => r.isErr).length}</span><span className="mm-grow" />
        <span className="mm-add" style={{ '--accent': '#4c6ef5' } as CSSProperties} onClick={() => st.copy(rows.map((r) => r.title + ' → ' + r.text).join('\n\n'))}><I n="copy" />hepsini kopyala</span></div>
      <div className="mm-hintl">{hint}</div>
      {k.run.resp?.stdout ? <pre className="mm-erm" style={{ margin: '0 0 6px' }} title="print çıktısı">{k.run.resp.stdout}</pre> : null}
      <div className="mm-erl">
        {rows.map((r, i) => (
          <div key={i} className={'mm-er' + (r.isErr ? ' bad' : '')}>
            <div className="mm-erb"><b>{r.title}</b><div className="mm-erm">{r.text}</div></div>
            <span className="mm-x" title="Kopyala" onClick={(e) => { e.stopPropagation(); st.copy(r.text) }}><I n="copy" /></span>
          </div>
        ))}
      </div>
    </div>
  )
}
