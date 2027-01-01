import { useRef, useState } from 'react'
import { clsInfo, fmt, partCodeH, partKey, partRel } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { CardShell, EyeBtn, EyePop, Hnd, useF } from './parts.tsx'
import { paint } from './Panels.tsx'
import type { InstNode, RegPart } from './types.ts'

/** Hazır sınıftaki ad (girdi, özellik, metot, metot parametresi): çift tıkla → sınıfın kaynak dosyasında değiştirilir (kapsam: bkz. kodsuz_src._rename).
 * `cls` yoksa (grafikteki sınıf) düz yazıdır. */
function RName({ cls, name, scope, method }: { cls: string | null; name: string; scope: 'param' | 'attr'; method?: string }) {
  const { st } = useK()
  const [v, setV] = useState<string | null>(null)
  const fin = useRef(false)   // Enter'dan sonra gelen blur ikinci kez yazmasın
  if (!cls) return <>{name}</>
  if (v === null) {
    return <span title={'Çift tıkla: adı kaynak dosyada değiştir (' + (scope === 'attr' ? 'sınıfın her yerinde' : (method === '__init__' ? 'kurucuda' : 'bu metotta')) + ')'}
      onDoubleClick={(e) => { e.stopPropagation(); fin.current = false; setV(name) }}>{name}</span>
  }
  const done = (ok: boolean) => {
    if (fin.current) return
    fin.current = true; const nv = v.trim(); setV(null)
    if (ok && nv && nv !== name) void st.regEdit(cls, { kind: 'rename', scope, method, old: name, new: nv })
  }
  return <input className="mm-rn" autoFocus value={v} size={Math.max(v.length, 4)} onChange={(e) => setV(e.target.value)} onMouseDown={(e) => e.stopPropagation()}
    onBlur={() => done(true)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false) }} />
}

/** Hazır sınıfın bir kaynak parçası (class başlığı ya da metot): başlığına tıklayınca kodu açılır; kod yerinde düzenlenir
 * (Kaydet / Ctrl+Enter dosyaya yazar, Esc vazgeçer). */
function SrcPart({ nid, cls, index, p, open }: { nid: number; cls: string; index: number; p: RegPart; open: boolean }) {
  const { st } = useK()
  const toggle = () => st.edit<InstNode>(nid, (x) => { const k = partKey(p); const cur = x.src ?? []; x.src = cur.includes(k) ? cur.filter((y) => y !== k) : cur.concat([k]); delete x.h })   // yükseklik içeriği izlesin
  const [draft, setDraft] = useState<string | null>(null)
  const h = partCodeH(p)
  const save = () => { const d = draft; setDraft(null); if (d !== null && d !== p.code) void st.regEdit(cls, { kind: 'part', index, old: p.code, code: d }) }
  return (
    <div className="mm-src">
      <div className="mm-srch" title={open ? 'Kodu gizle' : 'Kodu göster'} onMouseDown={(e) => e.stopPropagation()} onClick={toggle}>
        <I n="chev" cls="mm-pi" style={{ transform: open ? undefined : 'rotate(-90deg)' }} /><I n={p.kind === 'head' ? 'box' : 'bolt'} cls="mm-pi" style={{ color: 'var(--accent)' }} /><b>{p.kind === 'head' ? 'class ' + p.name : p.name}</b>
        {p.sig ? <span className="mm-srcs" title={p.name + p.sig}>{p.sig}</span> : null}
        <span className="mm-srcl">satır {p.line}</span><span className="mm-grow" />
        {!open ? null : draft === null
          ? (p.ro ? <span className="mm-srcl" title="Girintisi alınamayan çok satırlı metin içeriyor; dosyadan düzenleyin">salt okunur</span>
            : <span className="mm-add" title="Bu parçayı düzenle (çift tıkla da olur)" onClick={(e) => { e.stopPropagation(); setDraft(p.code) }}><I n="pen" />Düzenle</span>)
          : <>
            <span className="mm-add" title="Kaynak dosyaya yaz (Ctrl+Enter)" onClick={(e) => { e.stopPropagation(); save() }}><I n="check" />Kaydet</span>
            <span className="mm-add" title="Değişikliği bırak (Esc)" onClick={(e) => { e.stopPropagation(); setDraft(null) }}><I n="x" />Vazgeç</span>
          </>}
      </div>
      {partRel(p) ? (
        <div className="mm-srcr" title={[p.reads?.length ? 'okuduğu özellikler: ' + p.reads.join(', ') : '', p.writes?.length ? 'yazdığı özellikler: ' + p.writes.join(', ') : '', p.uses?.length ? 'kullandığı metotlar: ' + p.uses.join(', ') : ''].filter(Boolean).join('\n')}>
          {p.reads?.length ? <span><I n="arrow" style={{ transform: 'scaleX(-1)' }} />okur <b>{p.reads.join(', ')}</b></span> : null}
          {p.writes?.length ? <span><I n="exit" />yazar <b>{p.writes.join(', ')}</b></span> : null}
          {p.uses?.length ? <span><I n="bolt" />kullanır <b>{p.uses.join(', ')}</b></span> : null}
        </div>
      ) : null}
      {!open ? null : draft === null
        ? <pre className="mm-srcc mm-code" style={{ height: h }} onDoubleClick={() => { if (!p.ro) setDraft(p.code) }}>{p.code.split('\n').map((l, i) => <div key={i}>{paint(l)}{'\n'}</div>)}</pre>
        : <textarea className="mm-srcc" style={{ height: h }} autoFocus spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)}
          onMouseDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') setDraft(null)
            else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save()
            else if (e.key === 'Tab') {   // sekme: dört boşluk
              e.preventDefault(); const t = e.currentTarget; const a = t.selectionStart; const b = t.selectionEnd
              setDraft(draft.slice(0, a) + '    ' + draft.slice(b)); window.setTimeout(() => { t.selectionStart = t.selectionEnd = a + 4 })
            }
          }} />}
    </div>
  )
}

/** Örnek düğümü: grafikteki sınıfın (`cls`) ya da sunucudaki hazır sınıfın (`reg`) imzası + `s` (nesnenin kendisi) çıkışı. */
export function InstCard({ n }: { n: InstNode }) {
  const { s, st, g, run } = useK()
  const F = useF()
  const c = clsInfo(n, s.nodes, g.reg); if (!c) return null
  const rc = c.reg ? c.name : null   // hazır sınıf: adlar kaynak dosyada değiştirilebilir
  const vs = run.vis(n.id)
  const errOf = (title: string) => run.resp?.errs.find((e) => e.node === n.id && e.title === title)?.msg
  return (
    <CardShell n={n} icon="box" ph="degisken" runTitle="Bu örneği ve bağlı olduğu öğeleri çalıştır">
      <Hnd nid={n.id} hid="s" type={c.name} dir="out" title={'Nesnenin kendisi: ' + c.name} style={{ top: 12.5, right: -8, left: 'auto' }} />
      <div className="mm-desc"><span>Örnek · {c.name}</span>
        {c.parts?.length ? <span className="mm-add mm-srct" title={n.open ? 'Özet görünüm: yalnız girdiler, özellikler, metotlar' : 'Ayrıntılı görünüm: sınıfın kaynak kodu (düzenlenebilir)'}
          onMouseDown={(e) => e.stopPropagation()} onClick={() => st.edit<InstNode>(n.id, (x) => { x.open = !x.open; delete x.h })}><I n={n.open ? 'list' : 'code'} />{n.open ? 'Özet' : 'Kod'}</span> : null}
        {c.reg ? <span className="mm-add mm-srct" title="Sınıfı tuvalde aç: metotlar kart olarak, parametreleri ve bağlantılarıyla (değişiklikler kaynak dosyaya yazılır)"
          onMouseDown={(e) => e.stopPropagation()} onClick={() => void st.regToCanvas(n.id)}><I n="box" />Tuval</span> : null}
        {c.file && <span className="mm-file" title={'Kaynak dosya: ' + c.file}><I n="folder" /><span>{c.file}</span></span>}</div>
      <div className="mm-fpc">
        {c.inputs.map((p) => {
          const k = n.id + '|i:' + p.id; const icn = s.conns.find((x) => x.to === k)
          const tip = p.name + ': ' + p.type + (vs ? ' = ' + fmt(run.val(k), true) : '')
          return (
            <div key={p.id} className="mm-pill mm-tip" data-tip={tip}>
              <Hnd nid={n.id} hid={'i:' + p.id} type={p.type} dir="in" />
              <span className="mm-grow" style={{ font: '.74rem ui-monospace,Consolas,monospace', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><RName cls={rc} name={p.name} scope="param" method="__init__" /></span>
              <span className="mm-chipv">{vs ? F(n.id, run.val(k)) : (icn ? '← bağlı' : (p.def ? '= ' + p.def : ''))}</span>
              <span className="mm-badge" style={{ cursor: 'default' }}>{p.type}</span>
              <EyeBtn nid={n.id} id={'i' + p.id} />
              <EyePop nid={n.id} id={'i' + p.id} text={() => fmt(run.val(k), true)} />
            </div>
          )
        })}
      </div>
      <div className="mm-sech"><I n="arrow" style={{ transform: 'scaleX(-1)' }} />Özellikler</div>
      {c.props.map((p) => {
        const k = n.id + '|p:' + p.id
        return (
          <div key={p.id} className="mm-row mm-tip" data-tip={p.name + ': ' + p.type + (vs ? ' = ' + fmt(run.val(k), true) : '  (çalıştırılmadı)')}>
            <I n="exit" cls="mm-pi" /><span style={{ font: '.74rem ui-monospace,Consolas,monospace' }}><RName cls={rc} name={p.name} scope="attr" /></span>
            <span className="mm-badge" style={{ cursor: 'default' }}>{p.type}</span><span className="mm-grow" />
            <span className="mm-val">{F(n.id, run.val(k))}</span>
            <EyeBtn nid={n.id} id={'p' + p.id} /><Hnd nid={n.id} hid={'p:' + p.id} type={p.type} dir="out" />
            <EyePop nid={n.id} id={'p' + p.id} text={() => fmt(run.val(k), true)} />
          </div>
        )
      })}
      {!c.props.length && <div className="mm-empty">Özellik yok</div>}
      <div className="mm-sech"><I n="bolt" />Metotlar</div>
      {c.methods.map((m) => {
        const k = n.id + '|m' + m.id
        const wired = !m.params.length || m.params.some((p) => s.conns.some((x) => x.to === n.id + '|a' + m.id + '_' + p.id))
        const er = vs ? errOf(n.name + '.' + m.name + '()') : undefined
        return [
          <div key={'m' + m.id} className="mm-row">
            <I n="bolt" cls="mm-pi" style={{ color: 'var(--accent)' }} />
            <b style={{ font: '700 .74rem ui-monospace,Consolas,monospace' }}><RName cls={rc} name={m.name} scope="attr" /></b>
            <span className="mm-badge" style={{ cursor: 'default' }}>{m.type}</span><span className="mm-grow" />
            <span className="mm-val">{!vs ? '' : er ? '⚠ ' + er : (wired || run.has(k) ? F(n.id, run.val(k)) : '—')}</span>
            <span className="mm-x mm-run" title="Bu metodu şimdi çağır: nesne bellekte kalır, sonraki çağrılar aynı nesnede sürer" onClick={(e) => { e.stopPropagation(); void st.runNow(n.id, m.id) }}><I n="play" /></span>
            <EyeBtn nid={n.id} id={'m' + m.id} /><Hnd nid={n.id} hid={'m' + m.id} type={m.type} dir="out" />
            <EyePop nid={n.id} id={'m' + m.id} text={() => (er ? '⚠ ' + er : fmt(run.val(k), true))} />
          </div>,
          ...m.params.map((p) => (
            <div key={'a' + m.id + '_' + p.id} className="mm-row">
              <Hnd nid={n.id} hid={'a' + m.id + '_' + p.id} type={p.type} dir="in" />
              <I n="sl" cls="mm-pi" /><span style={{ font: '.72rem ui-monospace,Consolas,monospace' }}><RName cls={rc} name={p.name} scope="param" method={m.name} /></span>
              <span className="mm-badge" style={{ cursor: 'default' }}>{p.type}</span>
            </div>
          )),
        ]
      })}
      {!c.methods.length && <div className="mm-empty">Metot yok</div>}
      {n.open && c.parts?.length ? (
        <div className="mm-sech"><I n="code" />Kaynak kod<span className="mm-grow" />
          <span className="mm-add" style={{ cursor: 'pointer' }} title="Bütün metotların kodunu aç / kapat" onMouseDown={(e) => e.stopPropagation()}
            onClick={() => st.edit<InstNode>(n.id, (x) => { x.src = (x.src ?? []).length ? [] : (c.parts ?? []).map(partKey); delete x.h })}>
            <I n="list" />{(n.src ?? []).length ? 'Tümünü kapat' : 'Tümünü aç'}</span>
        </div>
      ) : null}
      {n.open && c.parts?.length ? c.parts.map((p, i) => <SrcPart key={i + ':' + p.name} nid={n.id} cls={c.name} index={i} p={p} open={(n.src ?? []).includes(partKey(p))} />) : null}
    </CardShell>
  )
}
