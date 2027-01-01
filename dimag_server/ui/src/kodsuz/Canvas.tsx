// Tuval: dünya katmanı (zoom/pan), kartlar, kablolar, paneller; klavye, tekerlek, kod senkronu.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import { fetchCode } from './api.ts'
import { BottomBar, Palette, ProjectPanel, TopBar } from './Bar.tsx'
import { ClassCard } from './ClassCard.tsx'
import { Ctx, makeRun } from './ctx.tsx'
import type { K } from './ctx.tsx'
import { layout, rects, sig } from './engine.ts'
import { FnCard } from './FnCard.tsx'
import { InputCard } from './InputCard.tsx'
import { InstCard } from './InstCard.tsx'
import { CodePanel, ResultPanel } from './Panels.tsx'
import { Store } from './store.ts'
import { ViewCard } from './ViewCard.tsx'
import { Wires } from './Wires.tsx'
import { Groups } from './Groups.tsx'

export function Canvas() {
  const scenario = useMemo(() => new URLSearchParams(window.location.search).get('scenario') ?? '', [])
  const storeRef = useRef<Store | null>(null)
  if (!storeRef.current) storeRef.current = new Store(scenario)
  const st = storeRef.current
  const s = useSyncExternalStore(st.subscribe, st.get)
  const fieldRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    st.field = fieldRef.current
    void st.init()
    if (scenario && st.fresh) st.fit()
    const el = fieldRef.current
    const kd = (e: KeyboardEvent) => {
      const inp = (e.target as HTMLElement | null)?.closest?.('input,textarea') as HTMLInputElement | null
      if (inp && !inp.readOnly) return   // yazı yazılırken kısayol yok; salt okunur başlık (karta tıklayınca odak orada kalır) kısayolları engellemez
      const cur = st.get()
      if ((e.key === 'Delete' || e.key === 'Backspace') && cur.wireSel !== null) {
        e.preventDefault(); const w = cur.wireSel; st.snap(); st.set((q) => ({ conns: q.conns.filter((x) => x.id !== w), wireSel: null })); return
      }
      if (e.key === 'Delete' && (cur.sels.length || cur.sel !== null)) { e.preventDefault(); st.removeNodes(cur.sels.length ? cur.sels : [cur.sel as number]); return }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = String(e.key).toLowerCase()
        if (k === 'g') { e.preventDefault(); if (e.shiftKey) st.ungroupSel(); else st.group(); return }
        if (k === 'c' && !window.getSelection()?.toString()) { if (st.copySel()) e.preventDefault(); return }   // seçili metin varsa tarayıcının kendi kopyalaması
        if (k === 'v') { if (st.paste()) e.preventDefault(); return }
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); st.undo() } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); st.redo() }
      }
    }
    const wh = (e: WheelEvent) => {
      e.preventDefault(); const r = (el as HTMLElement).getBoundingClientRect()
      st.zoomTo(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015))
    }
    const leave = () => st.flush(true)   // sekme kapanırken/yenilenirken bekleyen kayıt gitsin
    const front = () => st.refresh()   // pencere yeniden öne geldi: dosyalar bu arada dışarıda değişmiş olabilir
    window.addEventListener('focus', front)
    window.addEventListener('pagehide', leave)
    window.addEventListener('keydown', kd)
    el?.addEventListener('wheel', wh, { passive: false })
    return () => { window.removeEventListener('focus', front); window.removeEventListener('pagehide', leave); window.removeEventListener('keydown', kd); el?.removeEventListener('wheel', wh); st.dispose() }
  }, [st, scenario])

  // Python kodu: düzenlemeden 300 ms sonra sunucudan; hata olursa son kod kalır
  const sg = sig(s.nodes, s.conns)
  const fileSig = s.nodes.map((n) => n.file ?? '').join('|')
  useEffect(() => {
    let alive = true
    const t = window.setTimeout(() => {
      const c = st.get()
      fetchCode(c.nodes, c.conns, c.proj).then((r) => { if (alive && typeof r.code === 'string') st.set({ code: r.code, codeMap: r.map ?? {}, codeFiles: r.files ?? {} }) }, () => { /* son kodu koru */ })
    }, 300)
    return () => { alive = false; window.clearTimeout(t) }
  }, [st, sg, s.reg, fileSig, s.srcTick])

  const g = { nodes: s.nodes, conns: s.conns, reg: s.reg }
  const k: K = useMemo(() => ({ s, st, g, H: layout(g), R: rects(g), run: makeRun(s) }), [s, st]) // eslint-disable-line react-hooks/exhaustive-deps

  const world = { transform: 'translate(' + s.view.x + 'px,' + s.view.y + 'px) scale(' + s.view.k + ')' }
  return (
    <Ctx.Provider value={k}>
      <div className={'mm-root' + (k.run.stale ? ' mm-stale' : '')}>
        <TopBar />
        <div className="mm-field" ref={fieldRef}
          onClick={(e) => { if (e.target === e.currentTarget) st.set({ pend: null, colorFor: null, menuFor: null, wireSel: null, eyeFor: null, regMenu: false }) }}
          onMouseDown={(e) => st.fieldDown(e)}>
          <div className="mm-world" style={world}>
            <Groups />
            <Wires />
            {s.box && <div className="mm-selbox" style={{ left: s.box.x, top: s.box.y, width: s.box.w, height: s.box.h }} />}
            {s.nodes.map((n) => {
              if (n.t === 'inp') return <InputCard key={n.id} n={n} />
              if (n.t === 'cls') return <ClassCard key={n.id} n={n} />
              if (n.t === 'inst') return <InstCard key={n.id} n={n} />
              if (n.t === 'view') return <ViewCard key={n.id} n={n} />
              return n.parent && s.nodes.some((c) => c.t === 'cls' && c.id === n.parent) ? null : <FnCard key={n.id} n={n} />
            })}
          </div>
        </div>
        <ProjectPanel />
        <BottomBar />
        <div className="mm-side" style={{ width: s.rightW }}><div className="mm-rsz l" title="Sürükle: paneli genişlet/daralt" onMouseDown={(e) => st.resizeStart(e, 'right')} /><CodePanel /><ResultPanel /></div>
        {s.toast && <div className="mm-toast">{s.toast}</div>}
        {s.ghost && <div className="mm-pp mm-ghost" style={{ left: s.ghost.x, top: s.ghost.y, '--accent': s.ghost.color } as CSSProperties}>{s.ghost.text}</div>}
        <Palette />
      </div>
    </Ctx.Provider>
  )
}
