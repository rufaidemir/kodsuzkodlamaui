// Sağ paneller: Python kodu (sunucudan) ve Sonuç (değerler + hatalar).
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { errText } from './FnCard.tsx'
import { defColor, fileOf, fmt, isCls, isFn, isInp, isInst, nodeById, nodeKey } from './engine.ts'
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

// Python satırını renklendirme parçalarına ayırır (yorum, metin, anahtar sözcük, sayı); yalnız görünüm içindir.
const TOK = /(#.*$)|((?:[fFrRbB]{1,2})?(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))|\b(def|class|return|if|elif|else|for|while|in|not|and|or|is|import|from|as|pass|with|try|except|finally|raise|lambda|yield|break|continue|None|True|False)\b|\b(self)\b|\b(\d+(?:\.\d+)?)\b/g
function paint(line: string): ReactNode[] {
  const out: ReactNode[] = []; let last = 0; let prev = ''
  for (const m of line.matchAll(TOK)) {
    const i = m.index
    if (i > last) out.push(line.slice(last, i))
    const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : m[4] ? 'v' : 'n'
    out.push(<span key={i} className={cls}>{m[0]}</span>)
    last = i + m[0].length; prev = m[3] ?? ''
    if (prev === 'def' || prev === 'class') {   // tanımlanan ad
      const nm = /^(\s+)([A-Za-z_]\w*)/.exec(line.slice(last))
      if (nm) { out.push(nm[1], <span key={'d' + i} className="d">{nm[2]}</span>); last += nm[0].length }
    }
  }
  if (last < line.length) out.push(line.slice(last))
  return out
}

const CODE_KEY = 'dimag:kodsuz:code'   // kod paneli açık/kapalı (kişisel tercih)
const VIEW_KEY = 'dimag:kodsuz:codeview'   // kod paneli: 'all' tek program | 'file' dosya dosya

/** Kod paneli: satır numaralı, renklendirilmiş Python; seçili kart(lar)ın satırları kartın rengiyle vurgulanır ve görünür alana kaydırılır. */
export function CodePanel() {
  const { s } = useK()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(() => { try { return window.localStorage.getItem(CODE_KEY) !== '0' } catch { return true } })
  const toggle = () => { const o = !open; setOpen(o); try { window.localStorage.setItem(CODE_KEY, o ? '1' : '0') } catch { /* depolama kapalı */ } }
  const [fileMode, setFileMode] = useState(() => { try { return window.localStorage.getItem(VIEW_KEY) === 'file' } catch { return false } })
  const setMode = (f: boolean) => { setFileMode(f); try { window.localStorage.setItem(VIEW_KEY, f ? 'file' : 'all') } catch { /* depolama kapalı */ } }
  const [file, setFile] = useState('')   // dosya görünümünde gösterilen dosya; kart seçilince onun dosyasına geçer
  const selIds = s.sels.length ? s.sels : s.sel !== null ? [s.sel] : []
  const names = Object.keys(s.codeFiles)
  const selNode = nodeById(s.nodes, selIds[0] ?? null)
  const selFile = selNode ? fileOf(selNode, s.nodes) : ''
  useEffect(() => { if (selFile) setFile(selFile) }, [selFile])
  const byFile = fileMode && names.length > 0
  const cur = byFile ? (s.codeFiles[file] ? file : names[0]) : ''
  const view = byFile ? s.codeFiles[cur] : { code: s.code, map: s.codeMap }
  const lines = (view.code || '# sınıf, fonksiyon ya da girdi ekle').replace(/\n$/, '').split('\n')
  const hl: Record<number, string> = {}   // kod satırı -> vurgu rengi
  selIds.forEach((id) => {
    const n = nodeById(s.nodes, id); if (!n) return
    ;(view.map[id] ?? []).forEach(([a, b]) => { for (let i = a; i <= b; i++) if (!hl[i]) hl[i] = defColor(n) })
  })
  const first = Math.min(...Object.keys(hl).map(Number))
  const key = selIds.join(',') + '@' + cur + '@' + (Number.isFinite(first) ? first : '')
  useEffect(() => {
    box.current?.querySelector('.hl')?.scrollIntoView({ block: 'nearest' })
  }, [key])
  return (
    <div className={'mm-panel mm-codep' + (open ? '' : ' closed')}>
      <div className="mm-ph" style={{ cursor: 'pointer' }} title={open ? 'Kodu gizle' : 'Kodu göster'} onClick={toggle}><I n="code" style={{ color: '#4c6ef5' }} />Kod<span className="mm-grow" />
        {names.length > 0 ? (
          <span className="mm-seg" onClick={(e) => e.stopPropagation()}>
            <span className={fileMode ? '' : 'on'} title="Tuvalin tamamı tek program olarak (▶ Çalıştır bunu koşar)" onClick={() => setMode(false)}><I n="list" />Program</span>
            <span className={fileMode ? 'on' : ''} title="Projeye yazılan dosya; kart seçince onun dosyası gösterilir" onClick={() => setMode(true)}><I n="file" />Dosya</span>
          </span>
        ) : <span style={{ fontSize: '.64rem', fontWeight: 500, color: 'var(--bs-secondary-color)' }}>Python · canlı</span>}
        <I n="chev" style={{ transform: open ? undefined : 'rotate(-90deg)' }} /></div>
      {byFile && open && (
        <select className="mm-fsel" value={cur} title="Gösterilen dosya" onChange={(e) => setFile(e.target.value)}>
          {names.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      )}
      <div className="mm-code" ref={box} hidden={!open}>
        <div className="mm-cl-w">
          {lines.map((l, i) => {
            const c = hl[i + 1]; const edge = c ? (hl[i] ? '' : ' t') + (hl[i + 2] ? '' : ' b') : ''
            return (
              <div key={i} className={'mm-cl' + (c ? ' hl' + edge : '')} style={c ? ({ '--accent': c } as CSSProperties) : undefined}>
                <span className="mm-ln">{i + 1}</span><span className="mm-ct">{paint(l)}{'\n'}</span>
              </div>
            )
          })}
        </div>
      </div>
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
