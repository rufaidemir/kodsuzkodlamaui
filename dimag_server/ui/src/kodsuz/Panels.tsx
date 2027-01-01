// Sağ paneller: Python kodu (sunucudan) ve Sonuç (değerler + hatalar).
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { fetchDataPreview, fetchSource } from './api.ts'
import { fsize } from './Bar.tsx'
import { errText } from './FnCard.tsx'
import { defColor, fileOf, fmt, isCls, isFn, isInp, isInst, nodeById, nodeKey } from './engine.ts'
import { useK } from './ctx.tsx'
import type { K } from './ctx.tsx'
import type { DataPreview } from './types.ts'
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
export function paint(line: string): ReactNode[] {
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
/** Sınıf kaynağında (satırlar) `name` metodunun satır aralığı [ilk, son] (0 tabanlı; dekoratörleri dahil); yoksa null. */
function defRange(code: string[], name: string): [number, number] | null {
  const re = new RegExp('^\\s+(?:async\\s+)?def\\s+' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b')
  const i = code.findIndex((l) => re.test(l)); if (i < 0) return null
  const ind = code[i].search(/\S/); let a = i, b = i
  while (a > 0 && code[a - 1].trim().startsWith('@') && code[a - 1].search(/\S/) === ind) a--
  for (let j = i + 1; j < code.length; j++) { if (!code[j].trim()) continue; if (code[j].search(/\S/) <= ind) break; b = j }
  return [a, b]
}

export function CodePanel() {
  const { s, st } = useK()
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
  const srcNames = names.filter((x) => s.codeFiles[x].src)   // tuvalde açılmış hazır sınıfların dosyaları: program onları içe aktarır
  const canRen = byFile && s.tree.some((d) => d.files.some((f) => f.own && (d.dir ? d.dir + '/' : '') + f.name === cur))   // yalnız tuvalin ürettiği dosya
  const [ren, setRen] = useState<string | null>(null)   // dosyanın düzenlenen yeni adı
  const saveRen = () => { const v = ren; setRen(null); if (v && v !== cur.slice(0, -3)) void st.renameFile(cur, v).then((np) => { if (np) setFile(np) }) }
  const lines = (view.code || '# sınıf, fonksiyon ya da girdi ekle').replace(/\n$/, '').split('\n')
  const hl: Record<number, string> = {}   // kod satırı -> vurgu rengi
  selIds.forEach((id) => {
    const n = nodeById(s.nodes, id); if (!n) return
    ;(view.map[id] ?? []).forEach(([a, b]) => { for (let i = a; i <= b; i++) if (!hl[i]) hl[i] = defColor(n) })
  })
  // Seçim yokken (boşluğa tıklanınca) üretilen kodun tamamı; kart seçilince yalnız o kartın kodu:
  //  - hazır sınıf kartı / tuvalde açılmış hazır sınıf: sınıfın kaynak dosyasındaki kodu; metodu seçiliyse metot sınıfın içinde vurgulanır
  //  - tuvalde tanımlanan sınıfın metodu: üretilen koddaki sınıfı, metot vurgulu
  //  - diğer kartlar: üretilen koddaki kendi satırları (satır numaraları asıl yerlerindeki gibidir)
  const one = selIds.length === 1 ? selNode : undefined
  const par = one && one.t === 'fn' && one.parent != null ? nodeById(s.nodes, one.parent) : undefined
  const srcCls = isCls(one) && one.src ? one : isCls(par) && par.src ? par : undefined
  const regName = one && one.t === 'inst' && one.reg && s.reg.some((c) => c.name === one.reg) ? one.reg : srcCls?.src ? srcCls.src.name : ''
  const [src, setSrc] = useState<{ file: string; line: number; code: string } | null>(null)
  const [tick, setTick] = useState(0)   // tuvaldeki değişiklik dosyaya yazıldıktan sonra kaynağı yeniden oku
  useEffect(() => { const t = window.setTimeout(() => setTick((x) => x + 1), 1200); return () => window.clearTimeout(t) }, [s.nodes])
  useEffect(() => { setSrc(null) }, [regName])
  useEffect(() => {
    if (!regName) return
    let live = true
    void fetchSource(s.proj, regName).then((r) => { if (live) setSrc(r) })
    return () => { live = false }
  }, [regName, s.proj, s.reg, tick])
  // sol panelden seçilen veri dosyası (kart seçili değilken): kod yerine dosyanın başı gösterilir
  const dataSel = selIds.length ? null : s.dataSel
  const [data, setData] = useState<DataPreview | null>(null)
  useEffect(() => {
    setData(null)
    if (!dataSel || !s.proj) return
    let live = true
    void fetchDataPreview(s.proj.root, dataSel).then((r) => { if (live && r.ok) setData(r) })
    return () => { live = false }
  }, [dataSel, s.proj])
  const srcLines = src ? src.code.split('\n') : []
  const mName = src && isFn(one) ? (one.init ? '__init__' : one.name) : ''
  const mr = mName ? defRange(srcLines, mName) : null
  const clsRange = !src && isFn(one) && isCls(par) ? (view.map[par.id] ?? [])[0] : undefined   // üretilen koddaki sınıf: (class satırı, son satır)
  const own = lines.map((text, i) => ({ no: i + 1, text, c: hl[i + 1] as string | undefined })).filter((r) => r.c)
  const rows = data ? (data.binary ? ['(ikili dosya: içeriği metin olarak gösterilemez)'] : data.text.replace(/\n$/, '').split('\n')).map((text, i) => ({ no: i + 1, text, c: undefined as string | undefined }))
    : src ? srcLines.map((text, i) => ({ no: src.line + i, text, c: mr && one && i >= mr[0] && i <= mr[1] ? defColor(one) : undefined }))
    : clsRange ? lines.slice(clsRange[0] - 1, clsRange[1]).map((text, i) => ({ no: clsRange[0] + i, text, c: hl[clsRange[0] + i] as string | undefined }))
      : own.length ? (one ? own.map((r) => ({ ...r, c: undefined })) : own)
        : lines.map((text, i) => ({ no: i + 1, text, c: undefined as string | undefined }))
  const detail = data ? data.path + ' · ' + fsize(data.size) + (data.cut ? ' · yalnız başı gösteriliyor' : '')
    : src ? src.file + ' · ' + regName + (mName ? '.' + mName : '')
    : clsRange && isCls(par) && one ? par.name + '.' + one.name + ' · ' + (cur || 'üretilen kod')
      : own.length ? (one ? one.name : selIds.length + ' kart') + ' · ' + (cur || 'üretilen kod') : ''
  const key = selIds.join(',') + '@' + cur + '@' + (src ? src.file : '') + '@' + (mr ? mr[0] : '') + '@' + (data ? data.path : '')
  useEffect(() => {   // vurgulu metot görünür olsun; vurgu yoksa baştan
    const b = box.current; if (!b) return
    const h = b.querySelector<HTMLElement>('.hl')
    b.scrollTop = h ? Math.max(0, h.offsetTop - b.offsetTop - 40) : 0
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
      {byFile && open && (ren === null ? (
        <div className="mm-frow">
          <select className="mm-fsel" value={cur} title="Gösterilen dosya" onChange={(e) => setFile(e.target.value)}>
            {names.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          {canRen && <span className="mm-add" title="Dosyanın adını değiştir (klasörle birlikte yazılabilir: model/urun)" onClick={() => setRen(cur.slice(0, -3))}><I n="pen" />adını değiştir</span>}
        </div>
      ) : (
        <form className="mm-projf mm-frow" onSubmit={(e) => { e.preventDefault(); saveRen() }}>
          <input autoFocus value={ren} spellCheck={false} title="Yeni dosya adı (.py kendiliğinden eklenir)" onChange={(e) => setRen(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setRen(null) }} />
          <button type="submit" title="Dosyayı bu adla kaydet"><I n="check" />Kaydet</button>
          <button type="button" title="Vazgeç" onClick={() => setRen(null)}><I n="x" />Vazgeç</button>
        </form>
      ))}
      {!byFile && open && !selIds.length && !dataSel && srcNames.map((x) => (
        <div key={x} className="mm-hintl mm-lnk" title="Bu sınıf kendi dosyasında durur; program onu içe aktarır. Tıkla: dosyayı göster" onClick={() => { setMode(true); setFile(x) }}>
          <I n="file" /> {s.nodes.filter((n) => isCls(n) && n.src?.file === x).map((n) => n.name).join(', ')} sınıfı {x} dosyasında · göster</div>
      ))}
      {detail && open && <div className="mm-hintl" title={data ? 'Veri dosyası · tuvalde boşluğa tıkla: üretilen kodun tamamı' : 'Seçili kartın kodu · tuvalde boşluğa tıkla: üretilen kodun tamamı'}><I n={data ? 'data' : 'file'} /> {detail}</div>}
      <div className="mm-code" ref={box} hidden={!open}>
        <div className="mm-cl-w">
          {rows.map((r, i) => {
            const edge = r.c ? (rows[i - 1]?.c && rows[i - 1].no === r.no - 1 ? '' : ' t') + (rows[i + 1]?.c && rows[i + 1].no === r.no + 1 ? '' : ' b') : ''
            return (
              <div key={r.no} className={'mm-cl' + (r.c ? ' hl' + edge : '')} style={r.c ? ({ '--accent': r.c } as CSSProperties) : undefined}>
                <span className="mm-ln">{r.no}</span><span className="mm-ct">{data ? r.text : paint(r.text)}{'\n'}</span>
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
