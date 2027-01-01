import type { KeyboardEvent, MouseEvent } from 'react'
import { fmt, isBlock, isCls, isFn, isInp, lineLayout, nodeById, ports, typeCycle, KIND } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { AddHnd, CardShell, EyeBtn, EyePop, Hnd, useF } from './parts.tsx'
import type { BlockLine, FnNode, FnRec, GNode, LineBox, LineRef, LineRes, TextLine } from './types.ts'

const stop = (e: MouseEvent) => e.stopPropagation()

/** Hata metni: fonksiyon adı · satır N: mesaj + kaynak satır. */
export function errText(n: FnNode, rec: FnRec, nodes: GNode[]): string {
  if (!rec.err) return ''
  const l = n.lines[rec.err.line - 1]
  const src = l ? (isBlock(l) ? ports(l, nodes).label : l.text) : ''
  return n.name + ' · satır ' + rec.err.line + ': ' + rec.err.msg + (src ? '\n> ' + src : '')
}

function lineLabel(lr: LineRes | undefined, F: (v: Parameters<typeof fmt>[0]) => string): string {
  if (!lr) return ''
  return lr.k === 'a' ? '→ ' + lr.name + ' = ' + F(lr.val) : lr.k === 'r' ? '↩ ' + F(lr.val) : lr.k === 'x' ? '= ' + F(lr.val)
    : lr.k === 'c' ? '? ' + F(lr.val) : lr.k === 'l' ? '⟳ ' + lr.n + ' tur' : '⚠ ' + lr.msg
}

function RunPop({ fid, lid }: { fid: number; lid: number }) {
  const { s, st } = useK()
  const r = s.lineRun
  if (!r || r.key !== fid + ':' + lid) return null
  const full = r.loading ? 'çalışıyor…' : r.ok ? fmt(r.val, true) : (r.msg ?? '')
  const text = r.loading ? 'çalışıyor…' : r.ok ? 'sonuç: ' + fmt(r.val) : '⚠ ' + r.msg
  return (
    <div className={'mm-lp' + (!r.loading && !r.ok ? ' err' : '')}><span className="mm-lpt">{text}</span>
      <span className="mm-x" title="Kopyala" onClick={(e) => { stop(e); st.copy(full) }}><I n="copy" /></span>
      <span className="mm-x" title="Kapat" onClick={(e) => { stop(e); st.set({ lineRun: null }) }}><I n="x" /></span>
    </div>
  )
}

function LineView({ n, o, i, rec }: { n: FnNode; o: LineBox; i: number; rec: FnRec }) {
  const { s, st, run } = useK()
  const vs = run.vis(n.id)
  const F = useF(); const Fn = (v: Parameters<typeof fmt>[0]) => F(n.id, v)
  const l = o.l
  const remove = (e: MouseEvent) => { stop(e); st.edit<FnNode>(n.id, (f) => { f.lines.splice(f.lines.findIndex((x) => x.id === l.id), 1) }) }
  const play = (e: MouseEvent) => { stop(e); void st.runLine(n.id, l.id) }
  const tab = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return
    e.preventDefault(); const dd = e.shiftKey ? -1 : 1
    st.edit<FnNode>(n.id, (f) => { const x = f.lines.find((y) => y.id === l.id); if (x) x.ind = Math.max(0, (x.ind || 0) + dd) }, 'k' + l.id)
  }
  const indPx = (l.ind || 0) * 14
  const no = (
    <span className="mm-no" title="Sürükleyerek sırayı değiştir" onMouseDown={(e) => st.startReorder(n.id, l.id, e)}>{i + 1}</span>
  )
  const lr = vs ? rec.lines[l.id] : undefined
  if (o.t) {
    const tl = l as TextLine
    const lbl = lineLabel(lr, Fn)
    const lcopy = !lr ? '' : lr.k === 'e' ? lr.msg : fmt('val' in lr ? lr.val : null, true)
    return (
      <div className="mm-row ln">
        {no}
        <input className="mm-ti mono box" style={{ marginLeft: indPx }} value={tl.text} placeholder="kod (Tab: girinti)" onKeyDown={tab}
          onChange={(e) => st.edit<FnNode>(n.id, (f) => { const x = f.lines.find((y) => y.id === l.id) as TextLine | undefined; if (x) x.text = e.target.value }, 'l' + l.id)} />
        {lbl && <span className={'mm-badge mm-lb' + (lr && lr.k === 'e' ? ' err' : '')} title={lbl + ' — tıkla: kopyala'} onClick={(e) => { stop(e); if (lcopy) st.copy(lcopy) }}>{lbl}</span>}
        <span className="mm-x mm-run" title="Bu satırı çalıştır" onClick={play}><I n="play" /></span>
        <span className="mm-x" onClick={remove}><I n="x" /></span>
        {o.out && <Hnd nid={n.id} hid={'b:' + l.id + ':out'} type={o.out.type} dir="out" title="Atama çıktısı" />}
        <RunPop fid={n.id} lid={l.id} />
      </div>
    )
  }
  const bl = l as BlockLine
  const bad = s.conns.some((c) => c.to.indexOf(n.id + '|b:' + l.id + ':') === 0 && c.from.indexOf(n.id + '|b:') === 0
    && n.lines.findIndex((x) => x.id === Number(c.from.split(':')[1])) >= i)
  const pk = (k: string) => n.id + '|b:' + l.id + ':' + k
  const primKey = o.prim ? pk(o.prim.key) : ''
  const bk = lr && lr.k === 'e' ? lr.msg : (o.prim && run.has(primKey) ? fmt(run.val(primKey), true) : '')
  const bval = !vs ? '' : lr && lr.k === 'e' ? '⚠ ' + lr.msg : (o.prim && run.has(primKey) ? Fn(run.val(primKey)) : '')
  return (
    <div className={'mm-blk' + (bad ? ' bad' : '')} style={{ height: o.h - 4 }}>
      <div className="mm-bh">
        {no}<span style={{ flex: 'none', width: indPx }} />
        <span className="mm-x" title="Aç / kapat" onClick={(e) => { stop(e); st.edit<FnNode>(n.id, (f) => { const x = f.lines.find((y) => y.id === l.id) as BlockLine | undefined; if (x) x.open = !x.open }) }}>
          <I n="chev" style={{ transform: bl.open ? 'rotate(0deg)' : 'rotate(-90deg)' }} /></span>
        <I n={o.icon} cls="mm-pi" />
        <input className="mm-ti mono" style={{ flex: 'none', width: 64 }} value={bl.v || ('v' + l.id)} title="Tab: girinti" onKeyDown={tab}
          onChange={(e) => st.edit<FnNode>(n.id, (f) => { const x = f.lines.find((y) => y.id === l.id) as BlockLine | undefined; if (x) x.v = e.target.value }, 'bv' + l.id)} />
        <span className="mm-bl">= {o.label}</span>
        <span className="mm-bv" title={bval + ' — tıkla: kopyala'} onClick={(e) => { stop(e); if (bk) st.copy(bk) }}>{bval}</span>
        <span className="mm-x mm-run" title="Bu satırı çalıştır" onClick={play}><I n="play" /></span>
        <span className="mm-x" onClick={remove}><I n="x" /></span>
        {o.prim && <Hnd nid={n.id} hid={'b:' + l.id + ':' + o.prim.key} type={o.prim.type} dir="out" />}
        <RunPop fid={n.id} lid={l.id} />
      </div>
      {o.vis.map((p) => (
        <div key={p.key} className="mm-bp">
          <Hnd nid={n.id} hid={'b:' + l.id + ':' + p.key} type={p.type} dir={p.dir} /><span>{p.name}</span><span className="mm-grow" />
          <span className="mm-chipv">{run.has(pk(p.key)) ? Fn(run.val(pk(p.key))) : ''}</span>
          <span className="mm-badge" style={{ cursor: 'default' }}>{p.type === '*' ? '' : p.type}</span>
        </div>
      ))}
      {o.pre.length > 0 && <div className="mm-pvw" style={{ height: o.pre.length * 20 + 8 }}>{o.pre.map((t, j) => <div key={j} className="mm-pv">{t}</div>)}</div>}
    </div>
  )
}

function BlockMenu({ n }: { n: FnNode }) {
  const { s, st } = useK()
  const items: { label: string; icon: string; g: string; ref: LineRef }[] = [
    { label: 'Çarp  a × b', icon: 'hash', g: 'İşlem', ref: { t: 'op', op: 'mul' } },
    { label: 'Topla  a + b', icon: 'plus', g: 'İşlem', ref: { t: 'op', op: 'add' } },
    { label: 'Matris çarpımı  A @ B', icon: 'list', g: 'İşlem', ref: { t: 'op', op: 'matmul' } },
  ]
  s.nodes.forEach((m) => { if (isInp(m)) items.push({ label: m.name, icon: KIND[m.kind].icon, g: 'Değişken', ref: { t: 'node', id: m.id } }) })
  s.nodes.forEach((m) => { if (isFn(m) && m.id !== n.id && !m.init) items.push({ label: m.name + '()', icon: 'bolt', g: 'Fonksiyon', ref: { t: 'node', id: m.id } }) })
  s.nodes.forEach((m) => { if (isCls(m)) items.push({ label: m.name, icon: 'box', g: 'Sınıf', ref: { t: 'node', id: m.id } }) })
  const top = 62.5 + (n.init ? 0 : 36 * (n.params.length + 1)) + 32
  return (
    <div className="mm-menu" style={{ top, right: 12 }}>
      {items.map((it, j) => (
        <div key={j} className="mm-mi" onClick={(e) => {
          stop(e)
          st.mut((ns, _cs, nid) => { const f = nodeById(ns, n.id) as FnNode; f.lines.push({ id: nid, k: 'b', ref: it.ref, v: 'sonuc' + nid, open: false }) })
          st.set({ menuFor: null })
        }}>
          <I n={it.icon} cls="mm-pi" /><span>{it.label}</span><span className="mm-grow" /><span className="mm-mg">{it.g}</span>
        </div>
      ))}
    </div>
  )
}

export function FnCard({ n }: { n: FnNode }) {
  const { s, st, g, run } = useK()
  const F = useF(); const Fn = (v: Parameters<typeof fmt>[0]) => F(n.id, v)
  const par = n.parent ? nodeById(s.nodes, n.parent) : undefined
  const rec = run.fn(n.id); const vs = run.vis(n.id)
  const boxes = lineLayout(n, g)
  const retTip = 'dönüş: ' + n.type + (vs ? (rec.err ? '  ⚠ ' + rec.err.msg : ' = ' + fmt(rec.ret, true)) : '  (çalıştırılmadı)')
  const retText = () => (rec.err ? errText(n, rec, s.nodes) : fmt(rec.ret, true))
  const owner = isCls(par) ? (n.init ? par.name + ' · __init__ gövdesi' : par.name + ' içinde') : 'sınıfsız'
  return (
    <CardShell n={n} icon="bolt" ph="fonksiyon" runTitle="Bu öğeyi ve ona bağlı olanları çalıştır">
      <div className="mm-desc" title={n.lock ? 'Bu metot tuvalde birebir temsil edilemiyor: buradaki değişiklikler dosyaya yazılmaz' : undefined}>
        Fonksiyon · {owner}{n.deco?.length ? ' · @' + n.deco.join(' @') : ''}{n.lock ? ' · kilitli' : ''}</div>
      {!n.init && (
        <div className="mm-fpc">
          {n.params.map((p, pi) => (
            <div key={p.id} className="mm-pill mm-tip" data-tip={p.name + ': ' + p.type + (vs ? ' = ' + fmt(rec.args[pi], true) : '  (çalıştırılmadı)')}>
              <Hnd nid={n.id} hid={'a:' + p.id} type={p.type} dir="in" />
              <input className="mm-ti mono" value={p.name} placeholder="parametre"
                onChange={(e) => st.edit<FnNode>(n.id, (f) => { const x = f.params.find((y) => y.id === p.id); if (x) x.name = e.target.value }, 'p' + p.id)} />
              <span className="mm-chipv" title="Parametreye gelen değer — tıkla: kopyala" onClick={(e) => { stop(e); st.copy(fmt(rec.args[pi], true)) }}>{Fn(rec.args[pi])}</span>
              <button className="mm-badge" onClick={(e) => { stop(e); st.edit<FnNode>(n.id, (f) => { const x = f.params.find((y) => y.id === p.id); if (x) x.type = typeCycle(x.type, g) }) }}>{p.type}</button>
              <EyeBtn nid={n.id} id={'a' + p.id} />
              <span className="mm-x" onClick={(e) => { stop(e); st.edit<FnNode>(n.id, (f) => { f.params.splice(f.params.findIndex((y) => y.id === p.id), 1) }) }}><I n="x" /></span>
              <EyePop nid={n.id} id={'a' + p.id} text={() => fmt(rec.args[pi], true)} />
            </div>
          ))}
          <div className="mm-pill addp" onClick={(e) => {
            stop(e)
            const inFile = !!par && par.t === 'cls' && !!par.src   // dosyadaki sınıfın metodu: imza dosyaya yazılır, varsayılanı None olsun ki başka çağıranlar bozulmasın
            st.mut((ns, _cs, nid) => { const f = nodeById(ns, n.id) as FnNode; f.params.push({ id: nid, name: 'parametre' + n.params.length, type: 'text', ...(inFile ? { rdef: 'None' } : {}) }) })
            if (inFile) st.toast(n.name + ': parametre eklendi, ' + (par.t === 'cls' && par.src ? par.src.file : '') + ' dosyasına yazılır · istemediysen Ctrl+Z')
          }}>
            <AddHnd nid={n.id} /><I n="plus" style={{ color: 'var(--accent)' }} />parametre ekle
          </div>
        </div>
      )}
      <div className="mm-sech"><span className="mm-x" title={n.fold ? 'Kod satırlarını göster' : 'Kod satırlarını gizle'} onClick={(e) => { stop(e); st.foldFn(n.id) }}><I n="chev" style={{ transform: n.fold ? 'rotate(-90deg)' : undefined }} /></span>
        <I n="code" />Kod satırları<span className="mm-grow" />
        <span className="mm-add" onClick={(e) => { stop(e); st.set((q) => ({ menuFor: q.menuFor === n.id ? null : n.id })) }}><I n="plus" />blok</span>
        <span className="mm-add" onClick={(e) => { stop(e); st.mut((ns, _cs, nid) => { (nodeById(ns, n.id) as FnNode).lines.push({ id: nid, text: '' }) }) }}><I n="plus" />satır</span>
      </div>
      <div className="mm-lines">{n.fold
        ? <div className="mm-fold" title="Kod satırlarını göster" onClick={(e) => { stop(e); st.foldFn(n.id) }}><I n="list" />{n.lines.length} satır · göstermek için tıkla</div>
        : boxes.map((o, i) => <LineView key={o.l.id} n={n} o={o} i={i} rec={rec} />)}</div>
      {s.menuFor === n.id && <BlockMenu n={n} />}
      {!n.init && (
        <>
          <div className="mm-sech"><I n="arrow" style={{ transform: 'scaleX(-1)' }} />Çıktılar</div>
          <div className="mm-row mm-tip" data-tip={retTip}>
            <I n="exit" cls="mm-pi" /><span style={{ fontSize: '.76rem' }}>dönüş</span>
            <button className="mm-badge" onClick={(e) => { stop(e); st.edit<FnNode>(n.id, (f) => { f.type = typeCycle(f.type, g) }) }}>{n.type}</button>
            <span className="mm-grow" />
            <span className={'mm-val' + (vs && rec.err ? ' err' : '')} title={(!vs ? '' : rec.err ? 'hata: ' + rec.err.msg : Fn(rec.ret)) + ' — tıkla: kopyala'}
              onClick={(e) => { stop(e); if (vs) st.copy(retText()) }}>{!vs ? '' : rec.err ? 'hata: ' + rec.err.msg : Fn(rec.ret)}</span>
            <EyeBtn nid={n.id} id="r" /><Hnd nid={n.id} hid="r" type={n.type} dir="out" />
            <EyePop nid={n.id} id="r" text={retText} />
          </div>
        </>
      )}
    </CardShell>
  )
}
