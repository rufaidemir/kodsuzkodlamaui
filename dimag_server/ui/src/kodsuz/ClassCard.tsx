import type { MouseEvent } from 'react'
import { FnCard } from './FnCard.tsx'
import { Groups } from './Groups.tsx'
import { fmt, idfn, isFn, typeCycle } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { AddHnd, CardShell, EyeBtn, EyePop, Hnd, useF } from './parts.tsx'
import type { ClsNode, FnNode } from './types.ts'

const stop = (e: MouseEvent) => e.stopPropagation()

export function ClassCard({ n }: { n: ClsNode }) {
  const { s, st, g, R, run } = useK()
  const F = useF()
  const kids = s.nodes.filter((k): k is FnNode => isFn(k) && k.parent === n.id)
  const hasInit = kids.some((m) => m.init)
  const vs = run.vis(n.id)

  const addFn = (e: MouseEvent) => {
    stop(e)
    st.mut((ns, _cs, nid) => {
      const k = ns.filter((m) => m.t === 'fn' && m.parent === n.id).length
      ns.push({ id: nid, t: 'fn', parent: n.id, x: 8 + 14 * k, y: 8 + 14 * k, name: 'fonksiyon' + nid, type: 'text', params: [], lines: [{ id: nid + 1, text: 'pass' }] })
      return { sel: nid }
    })
  }
  const addInit = (e: MouseEvent) => {
    stop(e)
    st.mut((ns, _cs, nid) => {
      if (ns.some((m) => m.t === 'fn' && m.init && m.parent === n.id)) return
      ns.push({ id: nid, t: 'fn', init: true, parent: n.id, x: 8, y: 8, w: 270, name: '__init__', type: 'text', params: [], lines: [{ id: nid + 1, text: 'pass' }] })
      return { sel: nid }
    })
  }
  const addInst = (e: MouseEvent) => {
    stop(e)
    st.mut((ns, _cs, nid) => {
      const k = ns.filter((m) => m.t === 'inst' && m.cls === n.id).length + 1
      ns.push({ id: nid, t: 'inst', cls: n.id, x: R[n.id].x + R[n.id].w + 50, y: R[n.id].y + 40 * (k - 1), name: idfn(n.name).toLowerCase() + k })
      return { sel: nid }
    })
  }
  const dup = (e: MouseEvent) => {
    stop(e)
    st.mut((ns, _cs, nid) => {
      const gid = (k: number) => nid * 1000 + k; let k = 1
      const cl = structuredClone(ns.find((m) => m.id === n.id) as ClsNode)
      const ks = ns.filter((m): m is FnNode => m.t === 'fn' && m.parent === n.id).map((m) => structuredClone(m))
      cl.id = gid(0); cl.name = n.name + '2'; cl.x = n.x + 40; cl.y = n.y + 40
      cl.inputs.forEach((p) => { p.id = gid(k++) }); cl.props.forEach((p) => { p.id = gid(k++) })
      ns.push(cl)
      ks.forEach((m) => { m.id = gid(k++); m.parent = cl.id; m.params.forEach((p) => { p.id = gid(k++) }); m.lines.forEach((l) => { l.id = gid(k++) }); ns.push(m) })
      return { sel: cl.id }
    })
  }
  const setIn = (pid: number, f: (x: ClsNode['inputs'][number]) => void, tag?: string) =>
    st.edit<ClsNode>(n.id, (c) => { const x = c.inputs.find((y) => y.id === pid); if (x) f(x) }, tag)
  const setProp = (pid: number, f: (x: ClsNode['props'][number]) => void, tag?: string) =>
    st.edit<ClsNode>(n.id, (c) => { const x = c.props.find((y) => y.id === pid); if (x) f(x) }, tag)

  return (
    <CardShell n={n} icon="box" ph="SinifAdi" runTitle="Bu öğeyi ve ona bağlı olanları çalıştır">
      <div className="mm-codehd"><div><span className="kw">class</span> <span className="cn">{n.src ? n.src.name : n.name}</span>:
        {n.src ? (
          <span style={{ float: 'right', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="mm-file" title={'Tanım bu dosyada durur; tuvalde değişen metotlar oraya yazılır: ' + n.src.file}><I n="folder" /><span>{n.src.file}</span></span>
            <span className="mm-add" style={{ cursor: 'pointer' }} title="Özet karta dön: sınıf ve metot kartları tuvalden kalkar (dosya aynen kalır)"
              onMouseDown={stop} onClick={(e) => { stop(e); st.canvasToReg(n.id) }}><I n="list" />Özet</span>
          </span>
        ) : null}</div><div>&nbsp;&nbsp;<span className="kw">def</span> __init__(self,</div></div>
      <div className="mm-body">
        <div className="mm-pcol">
          {n.inputs.map((p) => {
            const ik = n.id + '|i:' + p.id; const icn = s.conns.find((x) => x.to === ik)
            const val = run.val(ik)
            const tip = p.name + ': ' + p.type + (icn ? (vs ? ' = ' + fmt(val, true) + '  (bağlı)' : '  (bağlı — çalıştırılmadı)') : (p.def ? ' = ' + p.def + '  (varsayılan)' : ''))
            return (
              <div key={p.id} className="mm-pill mm-tip" data-tip={tip}>
                <Hnd nid={n.id} hid={'i:' + p.id} type={p.type} dir="in" />
                <input className="mm-ti mono" value={p.name} placeholder="ad" onChange={(e) => setIn(p.id, (x) => { x.name = e.target.value }, 'p' + p.id)} />
                {icn && <span className="mm-chipv" title="Bağlı değer — tıkla: kopyala" onClick={(e) => { stop(e); st.copy(fmt(val, true)) }}>{vs ? F(n.id, val) : '← bağlı'}</span>}
                {!icn && <input className="mm-ti dv" value={p.def || ''} placeholder="= varsayılan" onChange={(e) => setIn(p.id, (x) => { x.def = e.target.value }, 'd' + p.id)} />}
                <button className="mm-badge" onClick={(e) => { stop(e); setIn(p.id, (x) => { x.type = typeCycle(x.type, g) }) }}>{p.type}</button>
                <EyeBtn nid={n.id} id={'i' + p.id} />
                <span className="mm-x" onClick={(e) => { stop(e); st.edit<ClsNode>(n.id, (c) => { c.inputs.splice(c.inputs.findIndex((y) => y.id === p.id), 1) }) }}><I n="x" /></span>
                <EyePop nid={n.id} id={'i' + p.id} text={() => fmt(val, true)} />
                <Hnd nid={n.id} hid={'n:' + p.id} type={p.type} dir="out" variant="ri" title="İç çıktı: bu girdiyi sınıfın içindeki fonksiyonlara ver" />
              </div>
            )
          })}
          <div className="mm-pill addp" onClick={(e) => { stop(e); st.mut((ns, _cs, nid) => { (ns.find((m) => m.id === n.id) as ClsNode).inputs.push({ id: nid, name: 'girdi' + n.inputs.length, type: 'text' }) }) }}>
            <AddHnd nid={n.id} /><I n="plus" style={{ color: 'var(--accent)' }} />parametre ekle
          </div>
        </div>
        <div className="mm-area" onDoubleClick={addFn}><Groups parent={n.id} />{kids.map((f) => <FnCard key={f.id} n={f} />)}</div>
      </div>
      <div className="mm-sech"><I n="arrow" style={{ transform: 'scaleX(-1)' }} />Çıktılar<span className="mm-grow" />
        {!hasInit && <span className="mm-add" title="__init__ gövdesi ekle" onClick={addInit}><I n="code" />init</span>}
        <span className="mm-add" title="Bu sınıftan yeni örnek oluştur" onClick={addInst}><I n="plus" />örnek</span>
        <span className="mm-add" title="Metot kartlarını ilişkilerine göre diz: çağıran solda, çağrılan sağında; çıktılara çok yazan altta" onClick={(e) => { stop(e); st.arrange(n.id) }}><I n="list" />diz</span>
        <span className="mm-add" title="Sınıfı çoğalt" onClick={dup}><I n="copy" />çoğalt</span>
        <span className="mm-add" onClick={(e) => { stop(e); st.mut((ns, _cs, nid) => { (ns.find((m) => m.id === n.id) as ClsNode).props.push({ id: nid, name: 'ozellik' + n.props.length, type: 'text' }) }) }}><I n="plus" />çıktı</span>
      </div>
      {n.props.map((p) => {
        const pk = n.id + '|p:' + p.id; const val = run.val(pk)
        return (
          <div key={p.id} className="mm-row mm-tip" data-tip={p.name + ': ' + p.type + (vs ? ' = ' + fmt(val, true) : '  (çalıştırılmadı)')}>
            <span className="mm-val" title="Tıkla: kopyala" onClick={(e) => { stop(e); if (vs) st.copy(fmt(val, true)) }}>{F(n.id, val)}</span>
            <span className="mm-grow" />
            <input className="mm-ti mono" style={{ flex: 'none', width: 190, textAlign: 'right' }} value={p.name} placeholder="ad" onChange={(e) => setProp(p.id, (x) => { x.name = e.target.value }, 'p' + p.id)} />
            <I n="exit" cls="mm-pi" />
            <button className="mm-badge" onClick={(e) => { stop(e); setProp(p.id, (x) => { x.type = typeCycle(x.type, g) }) }}>{p.type}</button>
            <EyeBtn nid={n.id} id={'p' + p.id} />
            <span className="mm-x" onClick={(e) => { stop(e); st.edit<ClsNode>(n.id, (c) => { c.props.splice(c.props.findIndex((y) => y.id === p.id), 1) }) }}><I n="x" /></span>
            <Hnd nid={n.id} hid={'p:' + p.id} type={p.type} dir="out" />
            <EyePop nid={n.id} id={'p' + p.id} text={() => fmt(val, true)} />
          </div>
        )
      })}
      {!n.props.length && <div className="mm-empty">Çıktı yok</div>}
    </CardShell>
  )
}
