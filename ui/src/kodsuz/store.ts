// Durum + geri al/yinele + kalıcılık + etkileşimler (sürükle, boyutlandır, kablola, sırala, çalıştır).
import type { MouseEvent as RMouseEvent } from 'react'
import { fetchDesign, fetchLib, fetchLibs, fetchLine, fetchRegistry, fetchRun, fetchTree, fsOp, saveDesign } from './api.ts'
import {
  clsInfo, DEFAULT_FILE, eff, idfn, isFn, layout, lineLayout, minH, minW, nodeById, nodeKey, rects, reorderForConn, sig, tok, upstream, valid, type G,
} from './engine.ts'
import { defaults, scenarioSiparis, type Graph } from './scenarios.ts'
import type { ClsNode, CodeView, Conn, FnNode, GNode, InpNode, InstNode, LibItem, LineRunState, Proj, Ran, RegClass, Snap, TreeDir, ViewT } from './types.ts'

export interface State {
  nid: number; sel: number | null; pend: string | null; colorFor: number | null
  nodes: GNode[]; conns: Conn[]; past: Snap[]; future: Snap[]; view: ViewT
  rst: boolean; menuFor: number | null; wireSel: number | null; lineRun: LineRunState | null
  toast: string | null; ran: Ran | null; running: boolean; runErr: string | null
  wd: { from: string; x: number; y: number } | null; eyeFor: string | null
  code: string; codeMap: Record<string, [number, number][]>; codeFiles: Record<string, CodeView>; reg: RegClass[]; regMenu: boolean
  proj: Proj | null; tree: TreeDir[]; projMenu: boolean; projErr: string | null
  py: { path: string; own: boolean } | null   // kodun çalıştığı Python (own: projenin kendi sanal ortamı)
  libs: string[]; lib: string; libItems: LibItem[]; libBusy: boolean; libErr: string | null   // kütüphane kataloğu
  sels: number[]; box: { x: number; y: number; w: number; h: number } | null   // çoklu seçim + sürüklenen seçim dikdörtgeni (dünya koordinatı)
  ghost: { x: number; y: number; text: string; color: string } | null         // paletten sürüklenen öğe (ekran koordinatı)
  fsMsg: { text: string; err: boolean } | null   // son dosya işleminin sonucu (ağacın üstünde gösterilir)
  dragging: boolean; fileWarn: string[]   // kart sürükleniyor (ağaçtaki bırakma hedefleri vurgulanır); son kayıttaki dosya uyarıları
}
interface MutRes { conns?: Conn[]; sel?: number | null }
type Patch = Partial<State> | null | undefined | void

const KEY = 'dimag:kodsuz:v1'
const PKEY = 'dimag:kodsuz:proj'   // seçili proje (kök + klasörler)
const LEFT_W = 276                // sol panelin tuvalde kapladığı genişlik (16 boşluk + 260 panel)

export class Store {
  state: State
  field: HTMLElement | null = null
  readonly scenario: string
  readonly fresh: boolean
  private listeners = new Set<() => void>()
  private lastTag: string | null = null
  private lastT = 0
  private saveT: number | undefined
  private toastT: number | undefined
  private saved: { nodes: GNode[]; conns: Conn[]; view: ViewT; nid: number }
  private lastFiles = ''   // son kayıtta yazılan dosyalar (değişince ağaç yenilenir)
  private proj0: Proj | null = null   // açılıştaki proje (depolama anahtarı buna bağlı; proje değişince sayfa yenilenir)

  constructor(scenario: string) {
    this.scenario = scenario
    const d: Graph = scenario === 'siparis' ? scenarioSiparis() : defaults()
    let view: ViewT = { k: 1, x: 0, y: 0 }; let fresh = true; let sel = d.sel; let nodes = d.nodes; let conns = d.conns; let nid = d.nid
    let proj: Proj | null = null
    try { const o = JSON.parse(window.localStorage.getItem(PKEY) || 'null') as Proj | null; if (o && typeof o.root === 'string' && Array.isArray(o.dirs)) proj = o } catch { /* proje yok */ }
    this.proj0 = proj
    if (proj && !scenario) { nodes = []; conns = []; sel = null }   // proje tuvali boş başlar (örnek tuval yalnız projesiz açılışta)
    try {
      const raw = window.localStorage.getItem(this.skey())
      const o = raw ? JSON.parse(raw) as { nodes?: GNode[]; conns?: Conn[]; nid?: number; view?: ViewT } : null
      if (o && Array.isArray(o.nodes) && Array.isArray(o.conns)) {
        fresh = false; nodes = o.nodes; conns = o.conns; nid = o.nid || nid; if (o.view && o.view.k) view = o.view; sel = null
      }
    } catch { /* depolama kapalıysa varsayılan tuval */ }
    this.fresh = fresh
    this.state = {
      nid, sel, pend: null, colorFor: null, nodes, conns, past: [], future: [], view,
      rst: false, menuFor: null, wireSel: null, lineRun: null, toast: null, ran: null, running: false, runErr: null,
      wd: null, eyeFor: null, code: '', codeMap: {}, codeFiles: {}, reg: [], regMenu: false, proj, tree: [], projMenu: true, projErr: null, py: null, libs: [], lib: '', libItems: [], libBusy: false, libErr: null, sels: [], box: null, ghost: null, dragging: false, fileWarn: [], fsMsg: null,
    }
    this.saved = { nodes, conns, view, nid }
  }

  skey(): string { return KEY + (this.scenario ? ':' + this.scenario : '') + (this.proj0 ? ':' + this.proj0.root : '') }
  subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  get = (): State => this.state
  get g(): G { return { nodes: this.state.nodes, conns: this.state.conns, reg: this.state.reg } }

  set(p: Partial<State> | ((s: State) => Patch)): void {
    const patch = typeof p === 'function' ? p(this.state) : p
    if (!patch) return
    this.state = { ...this.state, ...patch }
    this.persist()
    this.listeners.forEach((f) => f())
  }

  private persist(): void {
    const s = this.state
    if (this.saved.nodes === s.nodes && this.saved.conns === s.conns && this.saved.view === s.view && this.saved.nid === s.nid) return
    this.saved = { nodes: s.nodes, conns: s.conns, view: s.view, nid: s.nid }
    window.clearTimeout(this.saveT)
    this.saveT = window.setTimeout(() => {
      try { window.localStorage.setItem(this.skey(), JSON.stringify(this.saved)) } catch { /* depolama kapalı */ }
      this.saveProject()
    }, 300)
  }

  dispose(): void { window.clearTimeout(this.saveT); window.clearTimeout(this.toastT) }

  async loadRegistry(): Promise<void> { this.set({ reg: await fetchRegistry(this.state.proj) }) }

  // ---------- proje (klasör seçimi + projeye otomatik kayıt) ----------
  /** Açılış: proje seçiliyse klasör listesi ve projeye kayıtlı tuval (varsa tarayıcıdaki kopyanın yerine geçer). */
  async init(): Promise<void> {
    const p = this.state.proj
    if (p && !this.scenario) {
      const [t, d] = await Promise.all([fetchTree(p.root), fetchDesign(p.root)])
      if (!t.ok) this.set({ projErr: t.msg }); else this.set({ tree: t.dirs })
      if (d && Array.isArray(d.nodes) && Array.isArray(d.conns)) {
        this.set({ nodes: d.nodes, conns: d.conns, nid: d.nid || this.state.nid, view: d.view && d.view.k ? d.view : this.state.view, proj: { root: p.root, dirs: d.dirs ?? p.dirs }, past: [], future: [] })
      }
    }
    void fetchLibs(p ? p.root : null).then((r) => { if (r.ok) this.set({ libs: r.libs, py: { path: r.python, own: r.own_python } }); else this.set({ libErr: r.msg }) })   // proje yoksa sunucunun ortamı
    await this.loadRegistry()
  }
  /** Katalogda gösterilecek kütüphaneyi seç (ör. numpy, torch.nn): öğeleri projenin Python'undan okunur. */
  async pickLib(lib: string): Promise<void> {
    const p = this.state.proj; lib = lib.trim()
    if (!lib) { this.set({ lib: '', libItems: [], libErr: null }); return }
    this.set({ lib, libBusy: true, libErr: null })
    const r = await fetchLib(p ? p.root : null, lib)
    if (this.state.lib !== lib) return
    this.set(r.ok ? { libItems: r.items, libBusy: false } : { libItems: [], libBusy: false, libErr: r.msg })
  }
  /** Kütüphane öğesini tuvale fonksiyon kartı olarak ekle: zorunlu parametreler giriş olur, gövde `import` + çağrıdır (sonra düzenlenebilir). */
  addLib(it: LibItem, at?: { x: number; y: number }): void {
    const s = this.state; const id = s.nid; const lib = s.lib
    const params = it.params.map((name, i) => ({ id: id + 2 + i, name, type: '*' }))
    const v = s.view; const k = s.nodes.length % 6
    const pos = at ? { x: at.x - 24, y: at.y - 18 } : { x: (this.leftPad() + 480 - v.x) / v.k + 36 * k, y: (70 - v.y) / v.k + 36 * k }
    const n: FnNode = {
      id, t: 'fn', ...pos, name: it.name, type: '*', params,
      lines: [{ id: id + 1, text: 'import ' + lib }, { id: id + 2 + params.length, text: 'return ' + lib + '.' + it.name + '(' + it.params.join(', ') + ')' }],
    }
    this.lastTag = null
    this.set({ nodes: s.nodes.concat([n]), nid: id + params.length + 4, sel: id, sels: [], past: s.past.slice(-99).concat([{ nodes: s.nodes, conns: s.conns }]), future: [] })
    if (at) this.adopt(id)
  }
  /** Tuvali projeye yaz (kodsuz_tasarim.json + .py); senaryo tuvalleri yazılmaz. */
  private saveProject(): void {
    const s = this.state
    if (!s.proj || this.scenario) return
    void saveDesign(s.proj, { nodes: s.nodes, conns: s.conns, nid: s.nid, view: s.view }).then((r) => {
      if (!r.ok) { this.toast('Projeye yazılamadı: ' + r.msg); return }
      const files = JSON.stringify(r.files)
      if (files !== this.lastFiles) { this.lastFiles = files; void this.loadTree() }   // yeni/boşalan dosya: ağaç güncellensin
      if (r.warnings.join() !== this.state.fileWarn.join()) this.set({ fileWarn: r.warnings })
    })
  }
  async loadTree(): Promise<void> {
    const p = this.state.proj; if (!p) return
    const t = await fetchTree(p.root); if (t.ok) this.set({ tree: t.dirs })
  }
  /** Ağaçtan yeni dosya ya da paket klasörü; ad sunucuda modül adına çevrilir (boşluk → alt çizgi, dosyaya .py). */
  async newPath(path: string, kind: 'file' | 'dir'): Promise<boolean> {
    const p = this.state.proj; if (!p || !path.trim()) return false
    const r = await fsOp('', { root: p.root, path, kind })
    this.set({ fsMsg: r.ok ? { text: 'Oluşturuldu: ' + r.path, err: false } : { text: r.msg, err: true } })
    if (r.ok) await this.loadTree()
    return r.ok
  }
  /** Tuvalin dosyasını yeniden adlandır: dosya diskte taşınır, o dosyaya yazılan kartlar yeni yola bağlanır. */
  async renameFile(path: string, to: string): Promise<void> {
    const p = this.state.proj; if (!p || !to.trim()) return
    const r = await fsOp('/rename', { root: p.root, path, to })
    if (!r.ok) { this.set({ fsMsg: { text: r.msg, err: true } }); return }
    const np = r.path as string
    this.set({ fsMsg: { text: path + ' → ' + np, err: false } })
    this.mut((ns) => { ns.forEach((n) => { if (n.file === path) n.file = np }) })
    await this.loadTree()
  }
  /** Boş tuval dosyasını ya da boş paket klasörünü sil (doluysa sunucu reddeder). */
  async removePath(path: string, kind: 'file' | 'dir'): Promise<void> {
    const p = this.state.proj; if (!p) return
    const r = await fsOp('/delete', { root: p.root, path, kind })
    this.set({ fsMsg: r.ok ? { text: 'Silindi: ' + path, err: false } : { text: r.msg, err: true } })
    if (r.ok) await this.loadTree()
  }
  /** Kartları dosyaya ata. Hedef `f:<yol>` dosya ya da `d:<klasör>` (her kart o klasörde kendi adıyla yeni dosyaya gider). Metot sınıfıyla birlikte gider. */
  assignFile(ids: number[], drop: string): void {
    const dir = drop.startsWith('d:'); const target = drop.slice(2)
    this.mut((ns) => {
      const done = new Set<number>()
      ids.forEach((id) => {
        let n = nodeById(ns, id); if (!n) return
        if (n.t === 'fn' && n.parent) n = nodeById(ns, n.parent) ?? n
        if (done.has(n.id)) return
        done.add(n.id)
        const file = dir ? (target ? target + '/' : '') + idfn(n.name).toLowerCase() + '.py' : target
        if (file === DEFAULT_FILE) delete n.file; else n.file = file
      })
    })
  }
  /** Proje klasörünü seç (boş = projesiz). Tuval projeye ait olduğundan sayfa yenilenir. */
  async setProject(root: string): Promise<void> {
    root = root.trim()
    if (root) { const t = await fetchTree(root); if (!t.ok) { this.set({ projErr: t.msg }); return } }
    try { if (root) window.localStorage.setItem(PKEY, JSON.stringify({ root, dirs: [] })); else window.localStorage.removeItem(PKEY) } catch { /* depolama kapalı */ }
    window.location.reload()
  }
  /** Klasörü seçime ekle/çıkar: yalnız seçili klasörlerin sınıfları görünür; yeni görünenler tuvale dizilir. */
  async toggleDir(dir: string): Promise<void> {
    const p = this.state.proj; if (!p) return
    const proj = { root: p.root, dirs: p.dirs.includes(dir) ? p.dirs.filter((x) => x !== dir) : p.dirs.concat([dir]) }
    this.set({ proj })
    try { window.localStorage.setItem(PKEY, JSON.stringify(proj)) } catch { /* depolama kapalı */ }
    await this.loadRegistry()
    this.placeMissing()
    this.saveProject()
  }
  /** Kayıttaki sınıflardan tuvalde örneği olmayanları, görünen kartların altına satır satır diz (tek geri alma adımı). */
  private placeMissing(): void {
    const s = this.state
    const have = new Set(s.nodes.map((n) => (n.t === 'inst' ? n.reg : undefined)))
    const miss = s.reg.filter((c) => !have.has(c.name)); if (!miss.length) return
    const R = rects(this.g); let top = 0, left = 0
    const vis = s.nodes.filter((n) => n.t !== 'inst' || clsInfo(n, s.nodes, s.reg))
    if (vis.length) { top = Math.max(...vis.map((n) => R[n.id].y + R[n.id].h)) + 60; left = Math.min(...vis.map((n) => R[n.id].x)) }
    const GAP = 40, ROW_W = 1700; let x = left, y = top, rowH = 0
    const add = miss.map((c, i) => {
      const n: InstNode = { id: s.nid + i, t: 'inst', reg: c.name, name: idfn(c.name).toLowerCase() + '1', x: 0, y: 0 }
      const e = eff(n, this.g)
      if (x > left && x + e.w > left + ROW_W) { x = left; y += rowH + GAP; rowH = 0 }
      n.x = x; n.y = y; x += e.w + GAP; rowH = Math.max(rowH, e.h)
      return n
    })
    this.lastTag = null
    this.set({ nodes: s.nodes.concat(add), nid: s.nid + add.length, past: s.past.slice(-99).concat([{ nodes: s.nodes, conns: s.conns }]), future: [] })
    this.fit()
  }

  // ---------- geri al / yinele ----------
  snap(): void { this.set((s) => ({ past: s.past.slice(-99).concat([{ nodes: s.nodes, conns: s.conns }]), future: [] })) }
  undo(): void {
    this.set((s) => {
      if (!s.past.length) return null
      const p = s.past[s.past.length - 1]
      return { nodes: p.nodes, conns: p.conns, past: s.past.slice(0, -1), future: [{ nodes: s.nodes, conns: s.conns }].concat(s.future), pend: null, colorFor: null }
    })
  }
  redo(): void {
    this.set((s) => {
      if (!s.future.length) return null
      const p = s.future[0]
      return { nodes: p.nodes, conns: p.conns, future: s.future.slice(1), past: s.past.concat([{ nodes: s.nodes, conns: s.conns }]), pend: null, colorFor: null }
    })
  }

  // ---------- görünüm ----------
  zoomTo(px: number, py: number, f: number): void {
    this.set((s) => {
      const v = s.view; const k = Math.min(2, Math.max(0.2, v.k * f)); const wx = (px - v.x) / v.k, wy = (py - v.y) / v.k
      return { view: { k, x: px - wx * k, y: py - wy * k } }
    })
  }
  /** Sol panel açıkken tuvalin sol tarafında örtülen genişlik. */
  leftPad(): number { return this.state.projMenu ? LEFT_W : 0 }
  /** Hazır sınıfın tuvaldeki ilk kartını seç ve görünümün ortasına getir. */
  focusReg(name: string): void {
    const n = this.state.nodes.find((m) => m.t === 'inst' && m.reg === name); if (!n) { this.toast('Tuvalde kartı yok: sürükleyip bırak'); return }
    this.focusNode(n.id)
  }
  /** Kartı seç ve görünümün ortasına getir. */
  focusNode(id: number): void {
    const s = this.state; const n = nodeById(s.nodes, id); if (!n) return
    const r = rects(this.g)[n.id]; const sz = this.fieldSize(); const lp = this.leftPad(); const k = s.view.k
    this.set({ sel: n.id, sels: [], view: { k, x: lp + (sz.w - lp - 372) / 2 - (r.x + r.w / 2) * k, y: sz.h / 2 - (r.y + Math.min(r.h, 300) / 2) * k } })
  }
  fieldSize(): { w: number; h: number } {
    const r = this.field?.getBoundingClientRect(); return { w: r?.width || 1440, h: r?.height || 812 }
  }
  zoomBy(f: number): void { const { w, h } = this.fieldSize(); this.zoomTo((w - 372) / 2, h / 2, f) }
  fit(): void {
    const s = this.state; if (!s.nodes.length) return
    const R = rects(this.g); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
    Object.values(R).forEach((r) => { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h) })
    const lp = this.leftPad()
    const sz = this.fieldSize(); const aw = Math.max(300, sz.w - 440 - lp), ah = Math.max(300, sz.h - 112)   // 1440×860'ta 1000×700 (artifact)
    const k = Math.min(1.2, Math.max(0.2, Math.min(aw / (x1 - x0), ah / (y1 - y0))))
    this.set({ view: { k, x: lp + 30 + (aw - (x1 - x0) * k) / 2 - x0 * k, y: 20 + (ah - (y1 - y0) * k) / 2 - y0 * k } })
  }
  /** Tuvalde fare: orta tuş her yerde kaydırır (pan); sol tuş boş alanda seçim dikdörtgeni çizer. */
  fieldDown(e: RMouseEvent): void {
    if (e.button === 1) { e.preventDefault(); this.panStart(e); return }
    if (e.button !== 0 || (e.target as HTMLElement).closest('.mm-card,.mm-wl')) return
    const fr = this.field; if (!fr) return
    e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.()   // sürüklerken metin seçilmesin; açık düzenleme kapansın
    const at = (ev: { clientX: number; clientY: number }) => { const r = fr.getBoundingClientRect(); const v = this.state.view; return { x: (ev.clientX - r.left - v.x) / v.k, y: (ev.clientY - r.top - v.y) / v.k } }
    const a = at(e); const sx = e.clientX, sy = e.clientY; let moved = false
    const mv = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return
      moved = true; const b = at(ev)
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
      const s = this.state; const R = rects(this.g)
      const sels = s.nodes.filter((n) => {
        if (n.t === 'inst' && !clsInfo(n, s.nodes, s.reg)) return false   // görünmeyen kart seçilmez
        const r = R[n.id]; return r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y
      }).map((n) => n.id)
      this.set({ box, sels, sel: sels.length === 1 ? sels[0] : null })
    }
    const up = () => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up)
      if (moved) this.set({ box: null }); else this.set({ sels: [], sel: null })
    }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }
  private panStart(e: RMouseEvent): void {
    const v = this.state.view; const sx = e.clientX, sy = e.clientY
    const mv = (ev: MouseEvent) => this.set((s) => ({ view: { ...s.view, x: v.x + ev.clientX - sx, y: v.y + ev.clientY - sy } }))
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

  // ---------- değişiklik (geri al kaydıyla) ----------
  /** `f` kopya düğümler/kablolar üzerinde çalışır; sonra geçersiz kalan kablolar atılır. `tag`: art arda aynı yazım tek geri alma adımı (1,2 sn). */
  mut(f: (ns: GNode[], cs: Conn[], nid: number) => MutRes | void, tag?: string): void {
    const now = Date.now(); const merge = !!tag && this.lastTag === tag && now - this.lastT < 1200
    this.lastTag = tag || null; this.lastT = now
    this.set((s) => {
      const ns = structuredClone(s.nodes); let cs = structuredClone(s.conns)
      const r = f(ns, cs, s.nid) || undefined
      if (r && r.conns) cs = r.conns
      let H = layout({ nodes: ns, conns: cs, reg: s.reg })
      cs = cs.filter((c) => H[c.from] && H[c.to] && tok(H[c.from].type, H[c.to].type) && valid(c.from, c.to, ns))
      H = layout({ nodes: ns, conns: cs, reg: s.reg })
      return {
        nodes: ns, conns: cs, nid: s.nid + 2, pend: s.pend && H[s.pend] ? s.pend : null, sel: r && r.sel !== undefined ? r.sel : s.sel,
        past: merge ? s.past : s.past.slice(-99).concat([{ nodes: s.nodes, conns: s.conns }]), future: merge ? s.future : [],
      }
    })
  }
  resetTag(): void { this.lastTag = null }
  /** Tek düğümü düzenle (kopya üzerinde). */
  edit<T extends GNode = GNode>(id: number, f: (x: T) => void, tag?: string): void {
    this.mut((ns) => { const x = nodeById(ns, id) as T | undefined; if (x) f(x) }, tag)
  }

  /** Düğümü sil: içindeki fonksiyonlar tuvale çıkar (init gövdesi sınıfla gider), bağlı kablolar ve sınıfın örnekleri silinir. */
  removeNode(n: GNode): void { this.removeNodes([n.id]) }
  /** Birden çok düğümü tek geri alma adımıyla sil (kurallar `removeNode` ile aynı; birlikte silinen fonksiyon tuvale çıkmaz). */
  removeNodes(ids: number[]): void {
    if (!ids.length) return
    const RR = rects(this.g)
    this.mut((ns, cs) => {
      const gone: Record<number, true> = {}; ids.forEach((i) => { gone[i] = true })
      ns.forEach((m) => {
        if (m.t !== 'fn' || m.parent == null || !ids.includes(m.parent)) return
        if (m.init) gone[m.id] = true
        else if (!gone[m.id]) { m.parent = null; m.x = RR[m.id].x; m.y = RR[m.id].y }
      })
      for (let i = ns.length - 1; i >= 0; i--) {
        const m = ns[i]
        if (gone[m.id] || (m.t === 'inst' && m.cls !== undefined && ids.includes(m.cls))) { gone[m.id] = true; ns.splice(i, 1) }
      }
      return { conns: cs.filter((c) => !gone[nodeKey(c.from)] && !gone[nodeKey(c.to)]), sel: null }
    })
    this.set({ sels: [] })
  }

  // ---------- kablolama ----------
  clickH(key: string, po?: string | null): void {
    const s = this.state; const H = layout(this.g); const h = H[key]; const pend = po !== undefined ? po : s.pend
    if (!h) return
    if (h.dir === 'out') { this.set({ pend: s.pend === key ? null : key }); return }
    if (key.split('|')[1] === 'add') {
      const src = pend ? H[pend] : undefined
      if (!pend || !src || !valid(pend, key, s.nodes)) { this.set({ pend: null }); return }
      const from = pend; const cid = Number(key.split('|')[0]); const g = this.g
      this.mut((ns, cs, nid) => {
        const c = nodeById(ns, cid) as FnNode | ClsNode, sn = nodeById(ns, src.node) as GNode; const hp = from.split('|')[1]
        const list = c.t === 'fn' ? c.params : (c as ClsNode).inputs
        let nm = (c.t === 'fn' ? 'parametre' : 'girdi') + list.length
        if (sn.t === 'inp' || sn.t === 'fn') nm = sn.name
        else if (sn.t === 'inst') {
          const ci = clsInfo(sn, ns, g.reg)
          if (hp === 's') nm = sn.name
          else if (ci && hp[0] === 'p') nm = ci.props.find((x) => x.id === Number(hp.slice(2)))?.name ?? nm
          else if (ci && hp[0] === 'm') nm = ci.methods.find((x) => x.id === Number(hp.slice(1)))?.name ?? nm
        } else nm = (hp[0] === 'n' ? sn.inputs : sn.props).find((x) => x.id === Number(hp.slice(2)))?.name ?? nm
        list.push({ id: nid, name: nm, type: src.type })
        return { conns: cs.concat([{ id: nid + 1, from, to: cid + (c.t === 'fn' ? '|a:' : '|i:') + nid }]) }
      })
      this.set({ pend: null })
      return
    }
    if (pend && H[pend] && tok(H[pend].type, h.type) && valid(pend, key, s.nodes)) {
      this.lastTag = null
      this.set((st) => ({
        conns: st.conns.filter((c) => c.to !== key).concat([{ id: st.nid, from: pend, to: key }]), nid: st.nid + 1, pend: null,
        nodes: reorderForConn(st.nodes, pend, key),
        past: st.past.slice(-99).concat([{ nodes: st.nodes, conns: st.conns }]), future: [],
      }))
    } else if (pend) this.set({ pend: null })
  }

  startWire(key: string, e: RMouseEvent): void {
    e.stopPropagation(); e.preventDefault()
    const H0 = layout(this.g); const h0 = H0[key]; if (!h0) return
    const fr = (e.currentTarget as HTMLElement).closest('.mm-root')?.querySelector('.mm-field') as HTMLElement
    const at = (ev: MouseEvent) => { const r = fr.getBoundingClientRect(); const v = this.state.view; return { x: ((ev.clientX - r.left) - v.x) / v.k, y: ((ev.clientY - r.top) - v.y) / v.k } }
    const sx = e.clientX, sy = e.clientY; let moved = false
    const mv = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return
      moved = true; const p = at(ev); this.set({ wd: { from: key, x: p.x, y: p.y }, pend: h0.dir === 'out' ? key : null })
    }
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up)
      if (!moved) return
      const p = at(ev); const H = layout(this.g); const rad = 18 / this.state.view.k; let best: string | null = null, bd = 1e9
      Object.keys(H).forEach((k) => { const o = H[k]; if (k === key || o.dir === h0.dir) return; const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < rad && d < bd) { bd = d; best = k } })
      this.set({ wd: null })
      if (!best) { this.set({ pend: null }); return }
      if (h0.dir === 'out') this.clickH(best, key); else this.clickH(key, best)
    }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

  // ---------- sürükle / boyutlandır / sırala ----------
  startDrag(id: number, e: RMouseEvent): void {
    if (e.button !== 0) return   // orta tuş tuvale geçer (pan)
    e.stopPropagation()
    if ((e.target as HTMLElement).closest('input,textarea,button,.mm-x,.mm-dot,.mm-h,.mm-add,.mm-badge,.mm-pop,.mm-rz')) return
    const sc = this.state.view.k
    const n = nodeById(this.state.nodes, id); if (!n) return
    const sx = e.clientX, sy = e.clientY
    // çoklu seçimin içindeki kart sürüklenirse seçimin tamamı taşınır (sınıfıyla birlikte seçili fonksiyon sınıfla gider)
    const group = this.state.sels.length > 1 && this.state.sels.includes(id)
    const ids = group ? this.state.sels.filter((i) => { const m = nodeById(this.state.nodes, i); return !(m && m.t === 'fn' && m.parent != null && this.state.sels.includes(m.parent)) }) : [id]
    const o: Record<number, { x: number; y: number }> = {}
    this.state.nodes.forEach((m) => { if (ids.includes(m.id)) o[m.id] = { x: m.x, y: m.y } })
    this.set(group ? { colorFor: null, menuFor: null, wireSel: null } : { sel: id, sels: [], colorFor: null, menuFor: null, wireSel: null }); this.lastTag = null
    let pushed = false
    const mv = (ev: MouseEvent) => {
      if (!pushed) { pushed = true; this.snap() }
      this.set((s) => ({ dragging: true, nodes: s.nodes.map((m) => (o[m.id] ? { ...m, x: o[m.id].x + (ev.clientX - sx) / sc, y: o[m.id].y + (ev.clientY - sy) / sc } : m)) }))
    }
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up)
      const drop = pushed ? (document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-drop]') as HTMLElement | null)?.dataset.drop : undefined
      if (pushed) this.set({ dragging: false })
      if (drop) {   // dosya ağacına bırakıldı: kart yerinde kalır, dosyası değişir (sürüklemenin geri alma adımı atamayla birleşir)
        this.set((s) => ({ nodes: s.nodes.map((m) => (o[m.id] ? { ...m, x: o[m.id].x, y: o[m.id].y } : m)), past: s.past.slice(0, -1) }))
        this.assignFile(ids, drop)
        return
      }
      if (!group) this.adopt(id)
    }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }
  /** Bırakılan fonksiyon kartı bir sınıfın iç alanındaysa o sınıfın metodu olur; dışındaysa serbest kalır. */
  private adopt(id: number): void {
    this.set((s) => {
      const R = rects({ nodes: s.nodes, conns: s.conns, reg: s.reg }); const r = R[id]; const me = nodeById(s.nodes, id)
      if (!r || !me || me.t !== 'fn') return null
      const cx = r.x + r.w / 2, cy = r.y + 15; let tgt: GNode | null = null
      s.nodes.forEach((c) => { if (c.t === 'cls' && c.id !== id) { const a = R[c.id].ao as NonNullable<typeof r.ao>; if (cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h) tgt = c } })
      const t = tgt as GNode | null
      return {
        nodes: s.nodes.map((m) => {
          if (m.id !== id || m.t !== 'fn') return m
          if (t) { const a = R[t.id].ao as NonNullable<typeof r.ao>; return { ...m, parent: t.id, x: Math.max(0, r.x - a.x), y: Math.max(0, r.y - a.y) } }
          return { ...m, parent: null, x: r.x, y: r.y }
        }),
      }
    })
  }
  /** Palet öğesi: tıklayınca varsayılan yere, tuvale sürükleyip bırakınca bırakılan yere ekler (`add`'e dünya koordinatı verilir). */
  paletteDown(e: RMouseEvent, text: string, color: string, add: (at?: { x: number; y: number }) => void): void {
    if (e.button !== 0) return
    e.preventDefault()
    const sx = e.clientX, sy = e.clientY; let moved = false
    const mv = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return
      moved = true; this.set({ ghost: { x: ev.clientX, y: ev.clientY, text, color } })
    }
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up)
      if (!moved) { add(); return }
      this.set({ ghost: null })
      const r = this.field?.getBoundingClientRect(); const el = document.elementFromPoint(ev.clientX, ev.clientY)
      if (!r || !el || !this.field?.contains(el)) return   // tuvalin dışına (panel, çubuk) bırakıldı: vazgeç
      const v = this.state.view
      add({ x: (ev.clientX - r.left - v.x) / v.k, y: (ev.clientY - r.top - v.y) / v.k })
    }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

  startResize(id: number, side: string, e: RMouseEvent): void {
    e.stopPropagation(); e.preventDefault()
    const sc = this.state.view.k; const n = nodeById(this.state.nodes, id); if (!n) return
    const E = eff(n, this.g)
    const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y, ow = E.w, oh = E.h
    const mw = minW(n), mh = minH(n, this.g); this.lastTag = null; let pushed = false
    const hasParent = n.t === 'fn' && !!n.parent
    const mv = (ev: MouseEvent) => {
      if (!pushed) { pushed = true; this.snap() }
      const dx = (ev.clientX - sx) / sc, dy = (ev.clientY - sy) / sc; let x = ox, y = oy, w = ow, h = oh
      if (side.includes('e')) w = Math.max(mw, ow + dx)
      if (side.includes('w')) { w = Math.max(mw, ow - dx); x = ox + ow - w }
      if (side.includes('s')) h = Math.max(mh, oh + dy)
      if (side.includes('n')) { h = Math.max(mh, oh - dy); y = oy + oh - h }
      this.set((s) => ({ nodes: s.nodes.map((m) => (m.id === id ? { ...m, w, h, x: hasParent ? Math.max(0, x) : x, y: hasParent ? Math.max(0, y) : y } : m)) }))
    }
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

  startReorder(fid: number, lid: number, e: RMouseEvent): void {
    e.stopPropagation(); e.preventDefault()
    const cont = (e.currentTarget as HTMLElement).closest('.mm-lines') as HTMLElement; const sc = this.state.view.k
    this.snap(); this.lastTag = null
    const mv = (ev: MouseEvent) => {
      const rel = (ev.clientY - cont.getBoundingClientRect().top) / sc
      this.set((s) => {
        const f = nodeById(s.nodes, fid); if (!isFn(f)) return null
        const lay = []; let y = 0
        for (const l of f.lines) { const h = this.boxH(f, l.id, s); lay.push({ id: l.id, y, h }); y += h }
        let idx = lay.length - 1
        for (let i = 0; i < lay.length; i++) { if (rel < lay[i].y + lay[i].h) { idx = i; break } }
        const cur = lay.findIndex((o) => o.id === lid); if (cur < 0 || idx === cur) return null
        const ls = f.lines.slice(); const m = ls.splice(cur, 1)[0]; ls.splice(idx, 0, m)
        return { nodes: s.nodes.map((n) => (n.id === fid ? { ...f, lines: ls } : n)) }
      })
    }
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }
  private boxH(f: FnNode, lid: number, s: State): number {
    const o = lineLayout(f, { nodes: s.nodes, conns: s.conns, reg: s.reg }).find((b) => b.l.id === lid)
    return o ? o.h : 28
  }

  // ---------- çalıştırma (sunucuda gerçek Python) ----------
  async runNow(root: 'all' | number): Promise<void> {
    const s = this.state; const scope = root === 'all' ? null : upstream(root, s.nodes, s.conns); const sg = sig(s.nodes, s.conns)
    this.set({ running: true })
    const r = await fetchRun(s.nodes, s.conns, s.proj, scope ? Object.keys(scope).map(Number) : null, root === 'all' ? undefined : root)
    if (!r.ok) { this.set({ running: false, ran: null, runErr: r.msg }); this.toast('Çalıştırılamadı'); return }
    this.set({ running: false, runErr: null, ran: { root, scope, sig: sg, resp: r } })
  }
  clearRun(): void { this.set({ ran: null, runErr: null }) }

  async runLine(fid: number, lid: number): Promise<void> {
    const key = fid + ':' + lid; const s = this.state
    if (s.lineRun?.key === key) { this.set({ lineRun: null }); return }
    const f = nodeById(s.nodes, fid); if (!isFn(f)) return
    this.set({ lineRun: { key, loading: true } })
    const r = await fetchLine(s.nodes, s.conns, s.proj, fid, f.lines.findIndex((l) => l.id === lid))
    if (this.state.lineRun?.key !== key) return
    this.set({ lineRun: r.ok ? { key, loading: false, ok: true, val: r.val } : { key, loading: false, ok: false, msg: r.msg } })
  }

  // ---------- yardımcılar ----------
  copy(text: string): void {
    const done = () => this.toast('Kopyalandı')
    const fb = () => {
      try { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); done() } catch { this.toast('Kopyalanamadı') }
    }
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, fb); return } } catch { /* yedek yol */ }
    fb()
  }
  toast(msg: string): void {
    this.set({ toast: msg }); window.clearTimeout(this.toastT); this.toastT = window.setTimeout(() => this.set({ toast: null }), 1400)
  }

  reset(): void {
    const d = this.scenario === 'siparis' ? scenarioSiparis() : defaults()
    this.snap(); this.set({ nodes: d.nodes, conns: d.conns, view: { k: 1, x: 0, y: 0 }, sel: null, pend: null, colorFor: null, rst: false })
  }

  /** Paletten yeni düğüm: sol üst görünür köşeye göre dizilir. */
  addNode(t: 'cls' | 'fn' | 'inp' | 'reg', kind?: InpNode['kind'], name?: string, value?: string, at?: { x: number; y: number }): void {
    const v = this.state.view, ox = (this.leftPad() + 100 - v.x) / v.k, oy = (70 - v.y) / v.k
    const id = this.state.nid
    this.mut((ns, _cs, nid) => {
      const k = ns.length % 6; const base = { id: nid, x: ox + 36 * k, y: oy + 36 * k }
      const dx = t === 'cls' || t === 'reg' ? 260 : t === 'fn' ? 380 : 0   // türe göre varsayılan sütun
      const pos = at ? { x: at.x - 24, y: at.y - 18 } : { x: base.x + dx, y: base.y }   // bırakılan yer: imleç başlığın üstünde kalır
      if (t === 'cls') ns.push({ ...base, ...pos, t: 'cls', name: 'YeniSinif' + nid, inputs: [], props: [] })
      else if (t === 'fn') ns.push({ ...base, ...pos, t: 'fn', name: 'fonksiyon' + nid, type: 'text', params: [], lines: [{ id: nid + 1, text: 'pass' }] })
      else if (t === 'inp') ns.push({ ...base, ...pos, t: 'inp', kind: kind as InpNode['kind'], name: name as string, value: value as string })
      else {
        const nm = name as string; const cnt = ns.filter((m) => m.t === 'inst' && m.reg === nm).length + 1
        ns.push({ ...base, ...pos, t: 'inst', reg: nm, name: idfn(nm).toLowerCase() + cnt } as InstNode)
      }
      return { sel: nid }
    })
    if (at && t === 'fn') this.adopt(id)   // sınıfın içine bırakılan fonksiyon o sınıfın metodu olur
  }
}
