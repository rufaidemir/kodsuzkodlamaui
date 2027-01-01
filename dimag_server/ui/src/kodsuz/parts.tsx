// Kartlarda ortak küçük parçalar: tutamaç, göz (değer popover'ı), kart kabuğu.
import { useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { defColor, fileOf, fmt, nodeById, PALETTE, tok, valid } from './engine.ts'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import type { GNode, V } from './types.ts'

const stop = (e: MouseEvent) => e.stopPropagation()

/** Düğüm çalıştırıldıysa biçimli değer, değilse boş. */
export function useF() {
  const { run } = useK()
  return (id: number, v: V | undefined) => (run.vis(id) ? fmt(v) : '')
}

interface HndProps { nid: number; hid: string; type: string; dir: 'in' | 'out'; variant?: 'ri'; title?: string; style?: CSSProperties }
/** Bağlanabilir tutamaç: tıkla-tıkla ya da sürükleyerek kablolama. */
export function Hnd({ nid, hid, type, dir, variant, title, style }: HndProps) {
  const { s, st, H } = useK()
  const key = nid + '|' + hid
  let cls = 'mm-h' + (dir === 'out' ? (variant === 'ri' ? ' ri' : ' r') : '')
  if (s.pend === key) cls += ' pend'
  else if (s.pend && dir === 'in' && H[s.pend] && tok(H[s.pend].type, type) && valid(s.pend, key, s.nodes)) cls += ' ok'
  return <span className={cls} title={title} style={style} onMouseDown={(e) => st.startWire(key, e)} onClick={(e) => { e.stopPropagation(); st.clickH(key) }} />
}

/** "parametre ekle" / `add` giriş tutamacı (türsüz; kabloyla yeni girdi oluşturur). */
export function AddHnd({ nid }: { nid: number }) {
  const { s, st } = useK()
  const key = nid + '|add'
  return <span className={'mm-h' + (s.pend && valid(s.pend, key, s.nodes) ? ' ok' : '')} title="Bir çıktıyı buraya bağla: yeni parametre oluşur"
    onMouseDown={(e) => st.startWire(key, e)} onClick={(e) => { e.stopPropagation(); st.clickH(key) }} />
}

export function EyeBtn({ nid, id }: { nid: number; id: string }) {
  const { s, st, run } = useK()
  const open = s.eyeFor === nid + '|' + id
  return <span className="mm-x mm-eye" title="Şu anki değeri göster" onClick={(e) => {
    stop(e)
    if (open) { st.set({ eyeFor: null }); return }
    if (!run.vis(nid)) void st.runNow(nid)
    st.set({ eyeFor: nid + '|' + id })
  }}><I n="eye" /></span>
}

export function EyePop({ nid, id, text }: { nid: number; id: string; text: () => string }) {
  const { s, st, run } = useK()
  if (s.eyeFor !== nid + '|' + id) return null
  const t = run.vis(nid) ? text() : (s.running ? 'Çalışıyor…' : 'Henüz çalıştırılmadı')
  return (
    <div className="mm-ep"><span className="mm-lpt">{t}</span>
      <span className="mm-x" title="Kopyala" onClick={(e) => { stop(e); if (run.vis(nid)) st.copy(t) }}><I n="copy" /></span>
      <span className="mm-x" title="Kapat" onClick={(e) => { stop(e); st.set({ eyeFor: null }) }}><I n="x" /></span>
    </div>
  )
}

const SIDES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

interface ShellProps { n: GNode; icon: string; ph: string; runTitle: string; children: ReactNode }
/** `.mm-card`: sürüklenebilir, 8 yönlü boyutlandırılabilir; başlık (ad, ▶, renk, sil). */
/** Renk seçici: hazır renkler + özel renk (tarayıcının renk seçicisi ya da #rrggbb yazarak). `done`: seçim bitti, pencere kapanabilir
 * (özel renk sürüklenirken pencere açık kalır). */
export function ColorPop({ value, onPick }: { value: string; onPick: (c: string, done: boolean) => void }) {
  const [hex, setHex] = useState(value)
  const ok = (h: string) => /^#[0-9a-fA-F]{6}$/.test(h)
  return (
    <div className="mm-pop mm-cpop" onMouseDown={stop} onClick={stop} onDoubleClick={stop}>
      <div className="mm-cgrid">{PALETTE.map((c) => (
        <span key={c} className="mm-swc" title={c} style={{ background: c, boxShadow: c.toLowerCase() === value.toLowerCase() ? '0 0 0 2px var(--bs-body-bg),0 0 0 3.5px ' + c : undefined }}
          onClick={() => onPick(c, true)} />
      ))}</div>
      <div className="mm-crow">
        <label className="mm-add" title="Tarayıcının renk seçicisiyle özel renk"><I n="pen" />özel
          <input type="color" value={ok(value) ? value : '#4c6ef5'} onChange={(e) => { setHex(e.target.value); onPick(e.target.value, false) }} /></label>
        <input className="mm-chex" value={hex} placeholder="#rrggbb" maxLength={7} spellCheck={false}
          onChange={(e) => { const h = e.target.value.trim(); setHex(h); if (ok(h)) onPick(h, false) }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && ok(hex)) onPick(hex, true) }} />
        <span className="mm-add" title="Kapat" onClick={() => onPick(value, true)}><I n="check" />tamam</span>
      </div>
    </div>
  )
}

export function CardShell({ n, icon, ph, runTitle, children }: ShellProps) {
  const { s, st, R } = useK()
  const [editing, setEditing] = useState(false)   // başlık: tek tık sürükler, çift tık düzenler
  const ti = useRef<HTMLInputElement>(null)
  const e = R[n.id]; const color = defColor(n)
  const sn = nodeById(s.nodes, s.sel)
  const top = s.sel === n.id || (sn && sn.t === 'fn' && sn.parent === n.id)
  const style = { left: n.x, top: n.y, width: e.w, height: e.h, zIndex: top ? 10 : 1, '--accent': color } as CSSProperties
  return (
    <div className={'mm-card' + (s.sel === n.id || s.sels.includes(n.id) ? ' sel' : '')} style={style} onMouseDown={(ev) => st.startDrag(n.id, ev)}>
      {s.proj && !(n.t === 'fn' && n.parent) && !(n.t === 'inst' && n.reg && !s.conns.some((c) => c.from.startsWith(n.id + '|') || c.to.startsWith(n.id + '|'))) && (
        <span className={'mm-ftab' + (n.file ? '' : ' def')} title={'Bu kart şu dosyaya yazılır: ' + fileOf(n, s.nodes) + ' · değiştirmek için kartı sol ağaçtaki dosyaya sürükle'}><I n="file" />{fileOf(n, s.nodes)}</span>
      )}
      {SIDES.map((sd) => <span key={sd} className={'mm-rz ' + sd} onMouseDown={(ev) => st.startResize(n.id, sd, ev)} />)}
      <div className="mm-head" title={editing ? undefined : 'Adı düzenlemek için çift tıkla'}
        onDoubleClick={(ev) => { if ((ev.target as HTMLElement).closest('.mm-x,.mm-dot')) return; setEditing(true); window.setTimeout(() => { ti.current?.focus(); ti.current?.select() }) }}>
        <I n={icon} cls="mm-ico" />
        <input ref={ti} className={'mm-ti big' + (editing ? '' : ' ro')} value={n.name} placeholder={ph} readOnly={!editing} tabIndex={editing ? 0 : -1}
          onBlur={() => setEditing(false)} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === 'Escape') ev.currentTarget.blur() }}
          onChange={(ev) => st.edit(n.id, (x) => { x.name = ev.target.value }, 'n' + n.id)} />
        <span className="mm-x mm-hrun" title={runTitle} onClick={(ev) => { stop(ev); void st.runNow(n.id) }}><I n="play" /></span>
        <span className="mm-dot" onClick={(ev) => { stop(ev); st.set((q) => ({ colorFor: q.colorFor === n.id ? null : n.id })) }} />
        <span className="mm-x" onClick={(ev) => { stop(ev); st.removeNode(n) }}><I n="x" /></span>
      </div>
      {s.colorFor === n.id && (
        <ColorPop value={color} onPick={(c, done) => { st.edit(n.id, (x) => { x.color = c }, 'col' + n.id); if (done) st.set({ colorFor: null }) }} />
      )}
      {children}
    </div>
  )
}
