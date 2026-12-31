import { clsInfo, fmt } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { CardShell, EyeBtn, EyePop, Hnd, useF } from './parts.tsx'
import type { InstNode } from './types.ts'

/** Örnek düğümü: grafikteki sınıfın (`cls`) ya da sunucudaki hazır sınıfın (`reg`) imzası + `s` (nesnenin kendisi) çıkışı. */
export function InstCard({ n }: { n: InstNode }) {
  const { s, g, run } = useK()
  const F = useF()
  const c = clsInfo(n, s.nodes, g.reg); if (!c) return null
  const vs = run.vis(n.id)
  const errOf = (title: string) => run.resp?.errs.find((e) => e.node === n.id && e.title === title)?.msg
  return (
    <CardShell n={n} icon="box" ph="degisken" runTitle="Bu örneği ve bağlı olduğu öğeleri çalıştır">
      <Hnd nid={n.id} hid="s" type={c.name} dir="out" title={'Nesnenin kendisi: ' + c.name} style={{ top: 12.5, right: -8, left: 'auto' }} />
      <div className="mm-desc"><span>Örnek · {c.name}</span>
        {c.file && <span className="mm-file" title={'Kaynak dosya: ' + c.file}><I n="folder" /><span>{c.file}</span></span>}</div>
      <div className="mm-fpc">
        {c.inputs.map((p) => {
          const k = n.id + '|i:' + p.id; const icn = s.conns.find((x) => x.to === k)
          const tip = p.name + ': ' + p.type + (vs ? ' = ' + fmt(run.val(k), true) : '')
          return (
            <div key={p.id} className="mm-pill mm-tip" data-tip={tip}>
              <Hnd nid={n.id} hid={'i:' + p.id} type={p.type} dir="in" />
              <span className="mm-grow" style={{ font: '.74rem ui-monospace,Consolas,monospace', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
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
            <I n="exit" cls="mm-pi" /><span style={{ font: '.74rem ui-monospace,Consolas,monospace' }}>{p.name}</span>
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
            <b style={{ font: '700 .74rem ui-monospace,Consolas,monospace' }}>{m.name}</b>
            <span className="mm-badge" style={{ cursor: 'default' }}>{m.type}</span><span className="mm-grow" />
            <span className="mm-val">{!vs ? '' : er ? '⚠ ' + er : (wired ? F(n.id, run.val(k)) : '—')}</span>
            <EyeBtn nid={n.id} id={'m' + m.id} /><Hnd nid={n.id} hid={'m' + m.id} type={m.type} dir="out" />
            <EyePop nid={n.id} id={'m' + m.id} text={() => (er ? '⚠ ' + er : fmt(run.val(k), true))} />
          </div>,
          ...m.params.map((p) => (
            <div key={'a' + m.id + '_' + p.id} className="mm-row">
              <Hnd nid={n.id} hid={'a' + m.id + '_' + p.id} type={p.type} dir="in" />
              <I n="sl" cls="mm-pi" /><span style={{ font: '.72rem ui-monospace,Consolas,monospace' }}>{p.name}</span>
              <span className="mm-badge" style={{ cursor: 'default' }}>{p.type}</span>
            </div>
          )),
        ]
      })}
      {!c.methods.length && <div className="mm-empty">Metot yok</div>}
    </CardShell>
  )
}
