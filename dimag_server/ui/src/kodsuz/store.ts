// Durum + geri al/yinele + kalıcılık + etkileşimler (sürükle, boyutlandır, kablola, sırala, çalıştır).
import type { MouseEvent as RMouseEvent } from 'react'
import { classEdit, fetchClassNodes, fetchDesign, fetchLib, fetchLibs, fetchLine, fetchRegistry, fetchRun, fetchSession, fetchData, fetchTree, fsOp, resetKernel, saveDesign, saveSession } from './api.ts'
import {
  arrangeClass, clsInfo, COLORS, DEFAULT_FILE, eff, fileOf, idfn, isFn, layout, lineLayout, minH, minW, nodeById, nodeKey, rects, reorderForConn, sig, tok, upstream, valid, type G,
} from './engine.ts'
import { defaults, scenarioSiparis, type Graph } from './scenarios.ts'
import type { ClassOp, DataFile, Group, ClsNode, CodeView, Conn, FnNode, GNode, InpNode, InstNode, LibItem, LineRunState, Param, Proj, Ran, RegClass, RegFn, Snap, SrcSync, TreeDir, ViewT } from './types.ts'

export interface State {
  nid: number; sel: number | null; pend: string | null; colorFor: number | null
  nodes: GNode[]; conns: Conn[]; past: Snap[]; future: Snap[]; view: ViewT; groups: Group[]
  rst: boolean; menuFor: number | null; wireSel: number | null; lineRun: LineRunState | null
  toast: string | null; ran: Ran | null; running: boolean; runErr: string | null
  live: number   // oturumda (sunucuda, bellekte) yaşayan nesne sayısı
  wd: { from: string; x: number; y: number } | null; eyeFor: string | null
  code: string; codeMap: Record<string, [number, number][]>; codeFiles: Record<string, CodeView>; reg: RegClass[]; regFns: RegFn[]; regMenu: boolean; leftW: number; rightW: number
  proj: Proj | null; tree: TreeDir[]; projMenu: boolean; projErr: string | null
  py: { path: string; own: boolean } | null   // kodun çalıştığı Python (own: projenin kendi sanal ortamı)
  libs: string[]; lib: string; libItems: LibItem[]; libBusy: boolean; libErr: string | null   // kütüphane kataloğu
  sels: number[]; box: { x: number; y: number; w: number; h: number } | null   // çoklu seçim + sürüklenen seçim dikdörtgeni (dünya koordinatı)
  ghost: { x: number; y: number; text: string; color: string } | null         // paletten sürüklenen öğe (ekran koordinatı)
  fsMsg: { text: string; err: boolean } | null   // son dosya işleminin sonucu (ağacın üstünde gösterilir)
  srcTick: number   // tuvaldeki değişiklik kaynak dosyaya yazıldıkça artar: kod paneli dosyayı yeniden okur
  dataDir: string; data: DataFile[]; dataSel: string | null   // projenin veri klasörü, dosyaları ve kod panelinde önizlenen dosya
  dragging: boolean; fileWarn: string[]   // kart sürükleniyor (ağaçtaki bırakma hedefleri vurgulanır); son kayıttaki dosya uyarıları
}
interface MutRes { conns?: Conn[]; sel?: number | null }
type Patch = Partial<State> | null | undefined | void

const KEY = 'dimag:kodsuz:v1'
const PKEY = 'dimag:kodsuz:proj'   // seçili proje (kök + klasörler)
const WKEY = 'dimag:kodsuz:panels'   // yan panel genişlikleri [sol, sağ] (kişisel tercih)
const PANEL_W: [number, number] = [260, 340]   // yan panellerin varsayılan genişliği [sol, sağ]
const PANEL_MIN = 200
function panelW(): [number, number] {
  try { const v = JSON.parse(window.localStorage.getItem(WKEY) || 'null') as unknown; if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && x >= PANEL_MIN)) return [v[0], v[1]] } catch { /* depolama kapalı */ }
  return PANEL_W
}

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
  private saved: { nodes: GNode[]; conns: Conn[]; view: ViewT; nid: number; groups: Group[] }
  private ts = 0   // tuvalin son kayıt zamanı (ms)
  private lastFiles = ''   // son kayıtta yazılan dosyalar (değişince ağaç yenilenir)
  private proj0: Proj | null = null   // açılıştaki proje (depolama anahtarı buna bağlı; proje değişince sayfa yenilenir)

  constructor(scenario: string) {
    const d: Graph = scenario === 'siparis' ? scenarioSiparis() : defaults()
    let view: ViewT = { k: 1, x: 0, y: 0 }; let fresh = true; let sel = d.sel; let nodes = d.nodes; let conns = d.conns; let nid = d.nid
    let groups: Group[] = []
    let proj: Proj | null = null
    try { const o = JSON.parse(window.localStorage.getItem(PKEY) || 'null') as Proj | null; if (o && typeof o.root === 'string' && Array.isArray(o.dirs)) proj = o } catch { /* proje yok */ }
    this.proj0 = proj
    if (proj) scenario = ''   // proje seçiliyken örnek senaryo yok sayılır: proje her adreste aynı açılır ve kaydedilir
    this.scenario = scenario
    if (proj && !scenario) { nodes = []; conns = []; sel = null }   // proje tuvali boş başlar (örnek tuval yalnız projesiz açılışta)
    try {
      const raw = window.localStorage.getItem(this.skey())
      const o = raw ? JSON.parse(raw) as { nodes?: GNode[]; conns?: Conn[]; nid?: number; view?: ViewT; ts?: number; groups?: Group[] } : null
      if (o && Array.isArray(o.nodes) && Array.isArray(o.conns)) {
        this.ts = o.ts || 0
        fresh = false; nodes = o.nodes; conns = o.conns; nid = o.nid || nid; if (o.view && o.view.k) view = o.view; sel = null
        if (Array.isArray(o.groups)) groups = o.groups
      }
    } catch { /* depolama kapalıysa varsayılan tuval */ }
    this.fresh = fresh
    this.state = {
      nid, sel, pend: null, colorFor: null, nodes, conns, past: [], future: [], view, groups,
      rst: false, menuFor: null, wireSel: null, lineRun: null, toast: null, ran: null, running: false, runErr: null, live: 0,
      wd: null, eyeFor: null, code: '', codeMap: {}, codeFiles: {}, reg: [], regFns: [], regMenu: false, leftW: panelW()[0], rightW: panelW()[1], proj, tree: [], projMenu: true, projErr: null, py: null, libs: [], lib: '', libItems: [], libBusy: false, libErr: null, sels: [], box: null, ghost: null, dragging: false, fileWarn: [], fsMsg: null, dataDir: '', data: [], dataSel: null, srcTick: 0,
    }
    this.saved = { nodes, conns, view, nid, groups }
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
    if (this.saved.nodes === s.nodes && this.saved.conns === s.conns && this.saved.view === s.view && this.saved.nid === s.nid && this.saved.groups === s.groups) return
    this.saved = { nodes: s.nodes, conns: s.conns, view: s.view, nid: s.nid, groups: s.groups }
    this.ts = Date.now()
    window.clearTimeout(this.saveT)
    this.saveT = window.setTimeout(() => this.flush(), 300)
  }
  /** Bekleyen kaydı hemen yaz: tarayıcı deposuna ve sunucuya. Sayfa kapanırken de çağrılır (`leaving`). */
  flush(leaving = false): void {
    if (this.saveT === undefined) return
    window.clearTimeout(this.saveT); this.saveT = undefined
    try { window.localStorage.setItem(this.skey(), JSON.stringify({ ...this.saved, ts: this.ts })) } catch { /* depolama kapalı */ }
    this.saveRemote(leaving)
  }

  dispose(): void { this.flush(true); window.clearTimeout(this.toastT) }

  /** Hazır sınıfın kaynak dosyasını yerinde düzenle (parçanın kodu ya da sınıf içinde ad değişimi); sonra kayıt dosyadan yeniden okunur.
   * Dosya düzenlemesi tuvalin geri al/yinele geçmişine girmez. */
  async regEdit(name: string, op: ClassOp): Promise<void> {
    const r = await classEdit(this.state.proj, name, op)
    if (r.ok && r.name !== name) this.set((s) => ({ nodes: s.nodes.map((n) => (n.t === 'inst' && n.reg === name ? { ...n, reg: r.name } : n)) }))   // sınıfın adı değişti: kartları yeni ada bağla
    await this.loadRegistry()
    this.toast(r.ok ? 'Dosyaya yazıldı: ' + r.file : r.msg)
    if (r.ok && r.name !== name) this.saveRemote()
  }
  // ---------- gruplar (yalnız görsel; geri al/yinele geçmişine girmez) ----------
  /** Seçili kartları grupla. Seçim yalnız aynı sınıfın içindeki fonksiyon kartlarıysa grup o sınıfın içinde kurulur; değilse üst düzey kartlar
   * gruplanır (sınıfın içindeki kart sınıfıyla gider). Bir kart tek grupta olur: eski grubundan çıkar. */
  group(): void {
    const s = this.state
    const picked = (s.sels.length ? s.sels : s.sel !== null ? [s.sel] : []).map((i) => nodeById(s.nodes, i)).filter((n): n is GNode => !!n)
    const par = (n: GNode) => (n.t === 'fn' && n.parent != null ? n.parent : null)
    const inner = picked.length > 0 && par(picked[0]) !== null && picked.every((n) => par(n) === par(picked[0]))
    const ids = picked.filter((n) => inner || par(n) === null).map((n) => n.id)
    if (!ids.length) { this.toast('Gruplamak için kart seç: Shift+tık ya da boş alanda sürükle'); return }
    const rest = s.groups.map((g) => ({ ...g, ids: g.ids.filter((i) => !ids.includes(i)) })).filter((g) => g.ids.length)
    this.set({ groups: rest.concat([{ id: s.nid, name: 'Grup ' + (rest.length + 1), desc: '', color: COLORS[rest.length % COLORS.length], ids }]), nid: s.nid + 1 })
  }
  ungroup(id: number): void { this.set((s) => ({ groups: s.groups.filter((g) => g.id !== id) })) }
  /** Seçili kartların gruplarını çöz. */
  ungroupSel(): void {
    const s = this.state; const ids = s.sels.length ? s.sels : s.sel !== null ? [s.sel] : []
    this.set({ groups: s.groups.filter((g) => !g.ids.some((i) => ids.includes(i))) })
  }
  editGroup(id: number, patch: Partial<Pick<Group, 'name' | 'desc' | 'color'>>): void {
    this.set((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }))
  }
  /** Grup başlığından sürükleme: üyeler seçilir ve birlikte taşınır. */
  groupDown(id: number, e: RMouseEvent): void {
    const s = this.state; const g = s.groups.find((x) => x.id === id); if (!g || e.button !== 0) return
    const ids = g.ids.filter((i) => nodeById(s.nodes, i)); if (!ids.length) return
    this.set({ sels: ids, sel: ids.length === 1 ? ids[0] : null })
    this.startDrag(ids[0], e)
  }
  /** Sınıfın metot kartlarını ilişkilerine göre yeniden diz (bkz. engine.arrangeClass). */
  arrange(id: number): void {
    this.mut((ns, cs) => { const c = nodeById(ns, id); if (c && c.t === 'cls') arrangeClass(c, { nodes: ns, conns: cs, reg: this.state.reg }) })
  }
  /** Fonksiyon kartının kod satırlarını gizle/göster; aynı sütunda altındaki kardeş kartlar yükseklik farkı kadar kayar (üst üste binmesin). */
  foldFn(id: number): void {
    const h0 = rects(this.g)[id]?.h ?? 0
    this.mut((ns, cs) => {
      const f = nodeById(ns, id); if (!f || f.t !== 'fn') return
      f.fold = !f.fold; delete f.h
      const d = eff(f, { nodes: ns, conns: cs, reg: this.state.reg }).h - h0
      ns.forEach((m) => { if (m.t === 'fn' && m.id !== id && (m.parent ?? null) === (f.parent ?? null) && Math.abs(m.x - f.x) < 1 && m.y > f.y) m.y += d })
    })
  }
  /** Hazır sınıf kartını tuval biçiminde aç: sınıf kartı + her metot için fonksiyon kartı (tek geri alma adımı). Kart o sınıfın örneği olur,
   * kabloları ada göre yeni tutamaçlara taşınır. Tanım dosyada kalır; tuvalde değişen metotlar kayıtta o dosyaya yazılır. */
  async regToCanvas(id: number): Promise<void> {
    const n0 = nodeById(this.state.nodes, id); if (!n0 || n0.t !== 'inst' || !n0.reg) return
    const rc = this.state.reg.find((c) => c.name === n0.reg)
    const cn = await fetchClassNodes(this.state.proj, n0.reg)
    if (!rc || !cn) { this.toast('Sınıf tuvalde açılamadı'); return }
    const at = rects(this.g)[id]
    this.mut((ns, cs, nid) => {
      let k = 1; const gid = () => nid * 1000 + k++
      const inst = ns.find((m) => m.id === id) as InstNode
      const cls: ClsNode = { id: gid(), t: 'cls', x: at.x + 280 + 120, y: at.y, name: cn.cls.name, src: cn.cls.src,
        inputs: cn.cls.inputs.map((p) => ({ ...p, id: gid() })), props: cn.cls.props.map((p) => ({ ...p, id: gid() })) }
      ns.push(cls)
      const fns: FnNode[] = cn.fns.map((f) => ({ ...f, id: gid(), t: 'fn', parent: cls.id, x: 0, y: 0, fold: true, params: f.params.map((p) => ({ ...p, id: gid() })), lines: f.lines.map((l) => ({ ...l, id: gid() })) }))
      fns.forEach((f) => ns.push(f))
      arrangeClass(cls, { nodes: ns, conns: [], reg: this.state.reg })   // metot kartları ilişkilerine göre dizilir
      // örnek artık bu sınıf kartına bağlı; tutamaç kimlikleri ada göre eşlenir
      delete inst.reg; delete inst.open; delete inst.src; delete inst.w; delete inst.h; inst.cls = cls.id
      const byName = <T extends { name: string }>(a: T[], name?: string) => a.find((x) => x.name === name)
      const map = (h: string): string | null => {
        if (h === 's') return h
        if (h.startsWith('i:')) { const p = byName(cls.inputs, rc.inputs.find((x) => x.id === +h.slice(2))?.name); return p ? 'i:' + p.id : null }
        if (h.startsWith('p:')) { const p = byName(cls.props, rc.props.find((x) => x.id === +h.slice(2))?.name); return p ? 'p:' + p.id : null }
        const mm = /^([am])(\d+)(?:_(\d+))?$/.exec(h); if (!mm) return null
        const rm = rc.methods.find((x) => x.id === +mm[2]); const f = fns.find((x) => !x.init && x.name === rm?.name); if (!rm || !f) return null
        if (mm[1] === 'm') return 'm' + f.id
        const p = byName(f.params, rm.params.find((x) => x.id === +mm[3])?.name); return p ? 'a' + f.id + '_' + p.id : null
      }
      const conns: Conn[] = []
      cs.forEach((c) => {
        const [fa, fh] = c.from.split('|'); const [ta, th] = c.to.split('|')
        const from = +fa === id ? map(fh) : fh; const to = +ta === id ? map(th) : th
        if (from && to) conns.push({ ...c, from: fa + '|' + from, to: ta + '|' + to })
      })
      return { conns, sel: cls.id }
    })
  }
  /** Tuvalde açılmış hazır sınıfı yeniden özet karta çevir: sınıf ve metot kartları kalkar, örnekleri hazır sınıf kartına döner (kablolar ada göre). */
  canvasToReg(id: number): void {
    const c0 = nodeById(this.state.nodes, id); if (!c0 || c0.t !== 'cls' || !c0.src) return
    const rc = this.state.reg.find((c) => c.name === c0.src?.name)
    if (!rc) { this.toast('Sınıf kayıtta yok: klasörü sol panelde işaretli mi?'); return }
    this.mut((ns, cs) => {
      const cls = ns.find((m) => m.id === id) as ClsNode
      const fns = ns.filter((m): m is FnNode => m.t === 'fn' && m.parent === id)
      const gone = new Set([id, ...fns.map((f) => f.id)])
      const insts = new Set(ns.filter((m) => m.t === 'inst' && m.cls === id).map((m) => m.id))
      const byName = <T extends { name: string }>(a: T[], name?: string) => a.find((x) => x.name === name)
      const map = (h: string): string | null => {
        if (h === 's') return h
        if (h.startsWith('i:')) { const p = byName(rc.inputs, cls.inputs.find((x) => x.id === +h.slice(2))?.name); return p ? 'i:' + p.id : null }
        if (h.startsWith('p:')) { const p = byName(rc.props, cls.props.find((x) => x.id === +h.slice(2))?.name); return p ? 'p:' + p.id : null }
        const mm = /^([am])(\d+)(?:_(\d+))?$/.exec(h); if (!mm) return null
        const f = fns.find((x) => x.id === +mm[2]); const rm = rc.methods.find((x) => x.name === f?.name); if (!f || !rm) return null
        if (mm[1] === 'm') return 'm' + rm.id
        const p = byName(rm.params, f.params.find((x) => x.id === +mm[3])?.name); return p ? 'a' + rm.id + '_' + p.id : null
      }
      const conns: Conn[] = []
      cs.forEach((c) => {
        const [fa, fh] = c.from.split('|'); const [ta, th] = c.to.split('|')
        if (gone.has(+fa) || gone.has(+ta)) return
        const from = insts.has(+fa) ? map(fh) : fh; const to = insts.has(+ta) ? map(th) : th
        if (from && to) conns.push({ ...c, from: fa + '|' + from, to: ta + '|' + to })
      })
      for (let i = ns.length - 1; i >= 0; i--) {
        const m = ns[i]
        if (gone.has(m.id)) ns.splice(i, 1)
        else if (m.t === 'inst' && m.cls === id) { delete m.cls; m.reg = rc.name }
      }
      return { conns, sel: null }
    })
    void this.loadRegistry()   // dosyaya yazılan değişiklikler özet kartta görünsün
  }
  async loadRegistry(): Promise<void> { const r = await fetchRegistry(this.state.proj); this.set({ reg: r.classes, regFns: r.functions }) }

  // ---------- proje (klasör seçimi + projeye otomatik kayıt) ----------
  /** Açılış. Kalıcı veri sunucudadır (tarayıcı deposu yalnız hızlı kopyadır): son proje ve tuval oradan gelir; tarayıcıdaki kopya daha yeniyse o kalır
   * ve sunucuya yazılır. Örnek senaryolar (`?scenario=`) yalnız tarayıcıda tutulur. */
  async init(): Promise<void> {
    let p = this.state.proj
    if (!this.scenario) {
      if (!p) {
        const ss = await fetchSession()
        if (ss.root) {   // tarayıcı deposu boş ama sunucu son projeyi (ya da varsayılan projeyi) biliyor: onunla yeniden aç
          try { window.localStorage.setItem(PKEY, JSON.stringify({ root: ss.root, dirs: ss.dirs ?? [] })); window.location.reload(); return } catch { /* depolama kapalı: projesiz devam */ }
        }
      } else void saveSession(p.root)
      const d = await fetchDesign(p ? p.root : null)
      const usable = !!d && Array.isArray(d.nodes) && Array.isArray(d.conns)
      let firstOpen = false
      if (p && usable && d.dirs) { p = { root: p.root, dirs: d.dirs }; this.set({ proj: p }) }   // seçili klasörler projeyle saklanır
      else if (p && !usable && !p.dirs.length) firstOpen = true
      if (p) {
        const t = await fetchTree(p.root)
        if (!t.ok) this.set({ projErr: t.msg })
        else {
          if (firstOpen && t.default_dirs.length) { p = { root: p.root, dirs: t.default_dirs }; try { window.localStorage.setItem(PKEY, JSON.stringify(p)) } catch { /* depolama kapalı */ } }   // ilk açılış: asıl kod klasörleri seçili gelir
          this.set({ tree: t.dirs, proj: p }); void this.loadData()
        }
      }
      if (usable && (d.ts ?? 0) >= this.ts) {
        this.ts = d.ts ?? 0
        this.saved = { nodes: d.nodes, conns: d.conns, nid: d.nid || this.state.nid, view: d.view && d.view.k ? d.view : this.state.view, groups: Array.isArray(d.groups) ? d.groups : [] }
        this.set({ ...this.saved, past: [], future: [] })
      } else if (this.ts) this.saveRemote()   // tarayıcıdaki kopya daha yeni (ör. son kayıt sunucuya ulaşmadan sayfa kapandı)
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
  /** Kütüphane öğesini ya da koddaki fonksiyonu tuvale fonksiyon kartı olarak ekle: zorunlu parametreler giriş olur, gövde `import` + çağrıdır
   * (sonra düzenlenebilir). `lib`: içe aktarılacak modül (verilmezse katalogda açık olan kütüphane). */
  addLib(it: { name: string; params: string[] }, at?: { x: number; y: number }, lib: string = this.state.lib): void {
    const s = this.state; const id = s.nid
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
  /** Tuvali sunucuya kaydet: projede proje klasörüne (kod dosyalarıyla), projesizken kullanıcı klasörüne. Senaryo tuvalleri yazılmaz. */
  private saveRemote(leaving = false): void {
    const s = this.state
    if (this.scenario) return
    const live = new Set(s.nodes.map((n) => n.id))   // silinen kartlar gruplardan düşer; boşalan grup kaydedilmez
    const groups = s.groups.map((g) => ({ ...g, ids: g.ids.filter((i) => live.has(i)) })).filter((g) => g.ids.length)
    void saveDesign(s.proj, { nodes: s.nodes, conns: s.conns, nid: s.nid, view: s.view, ts: this.ts, groups }, leaving).then((r) => {
      if (leaving) return
      if (!r.ok) { this.toast('Kaydedilemedi: ' + r.msg); return }
      const files = JSON.stringify(r.files)
      if (files !== this.lastFiles) { this.lastFiles = files; void this.loadTree() }   // yeni/boşalan dosya: ağaç güncellensin
      if (r.warnings.join() !== this.state.fileWarn.join()) this.set({ fileWarn: r.warnings })
      if (s.nodes.some((n) => n.t === 'cls' && n.src)) this.set((q) => ({ srcTick: q.srcTick + 1 }))
      if (r.sync?.length && this.state.nodes === s.nodes) this.applySync(r.sync)   // bu arada tuval değiştiyse sonraki kayıt yeniden bakar
    })
  }
  /** Dosyalar tuval dışında değişmiş olabilir (editör, başka araç): hazır sınıf kaydını yeniden oku, tuvalde açılmış sınıfları dosyalarıyla eşitle.
   * Pencere yeniden öne gelince çağrılır. */
  refresh(): void {
    if (this.scenario || !this.state.proj) return
    void this.loadRegistry()
    if (this.state.nodes.some((n) => n.t === 'cls' && n.src)) { this.flush(); this.saveRemote() }
  }
  /** Kaynak dosyadaki değişiklikleri tuvalde açılmış sınıflara uygula (bkz. server sync_src). Dosya değişikliği geri al/yinele geçmişine girmez.
   * Yenilenen metot kartı yerini ve boyutunu korur; parametre kimlikleri ada göre korunur (kablolar kalır), geçersiz kalan kablolar atılır. */
  private applySync(sync: SrcSync[]): void {
    const msgs: string[] = []
    this.set((s) => {
      const ns = structuredClone(s.nodes); let k = 1; const gid = () => s.nid * 1000 + k++
      const body = (f: SrcSync['add'][number]['fn'], old?: FnNode) => ({
        ...f, params: f.params.map((p) => ({ ...p, id: old?.params.find((q) => q.name === p.name)?.id ?? gid() })), lines: f.lines.map((l) => ({ ...l, id: gid() })),
      })
      sync.forEach((d) => {
        const cls = ns.find((n): n is ClsNode => n.id === d.id && n.t === 'cls'); if (!cls || !cls.src) return
        const inputs = (ps?: Param[]) => { if (ps) cls.inputs = ps.map((p) => ({ ...p, id: cls.inputs.find((q) => q.name === p.name)?.id ?? gid() })) }
        d.set.forEach((x) => {
          const i = ns.findIndex((n) => n.id === x.id); const old = ns[i]; if (!old || old.t !== 'fn') return
          const { id, x: px, y, w, h, color, file, parent, fold } = old
          ns[i] = { id, x: px, y, w, h, color, file, parent, fold, t: 'fn', ...body(x.fn, old) }
          inputs(x.inputs)
        })
        d.add.forEach((x) => {
          const sib = ns.filter((n): n is FnNode => n.t === 'fn' && n.parent === cls.id)   // yeni kart: kardeşlerinin altına, en soldaki sütuna
          const g = { nodes: ns, conns: [], reg: s.reg }
          ns.push({ id: gid(), t: 'fn', parent: cls.id, fold: true, x: sib.length ? Math.min(...sib.map((f) => f.x)) : 12, y: sib.length ? Math.max(...sib.map((f) => f.y + eff(f, g).h)) + 16 : 12, ...body(x.fn) })
          inputs(x.inputs)
        })
        d.del.forEach((fid) => { const i = ns.findIndex((n) => n.id === fid); if (i >= 0) ns.splice(i, 1) })
        d.src.forEach((x) => { const f = ns.find((n) => n.id === x.id); if (f && f.t === 'fn') f.src = x.src })
        if (d.props) cls.props = cls.props.concat(d.props.map((p) => ({ ...p, id: gid() })))
        if (d.known) cls.src = { ...cls.src, known: d.known }
        const parts = [d.add.length && d.add.length + ' yeni metot', d.set.length && d.set.length + ' metot yenilendi', d.del.length && d.del.length + ' metot kalktı'].filter(Boolean)
        if (parts.length) msgs.push(cls.name + ' (' + parts.join(', ') + ')')
      })
      const H = layout({ nodes: ns, conns: s.conns, reg: s.reg })
      const cs = s.conns.filter((c) => H[c.from] && H[c.to] && tok(H[c.from].type, H[c.to].type) && valid(c.from, c.to, ns))
      return { nodes: ns, conns: cs.length === s.conns.length ? s.conns : cs, nid: s.nid + 2, sel: s.sel !== null && !ns.some((n) => n.id === s.sel) ? null : s.sel }
    })
    if (msgs.length) this.toast('Dosyadan güncellendi: ' + msgs.join('; '))
  }
  async loadTree(): Promise<void> {
    const p = this.state.proj; if (!p) return
    const t = await fetchTree(p.root); if (t.ok) this.set({ tree: t.dirs })
    void this.loadData()
  }
  async loadData(): Promise<void> {
    const p = this.state.proj; if (!p) return
    const d = await fetchData(p.root); this.set({ dataDir: d.dir, data: d.files })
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
  async renameFile(path: string, to: string): Promise<string | null> {
    const p = this.state.proj; if (!p || !to.trim()) return null
    const r = await fsOp('/rename', { root: p.root, path, to })
    if (!r.ok) { this.set({ fsMsg: { text: r.msg, err: true } }); this.toast(r.msg); return null }
    const np = r.path as string
    this.set({ fsMsg: { text: path + ' → ' + np, err: false } })
    // varsayılan dosya yeniden adlandırılınca dosyası seçilmemiş kartlar da yeni dosyaya bağlanır (yoksa eski adla yeniden oluşurdu)
    this.mut((ns) => { ns.forEach((n) => { if (n.file === path || (path === DEFAULT_FILE && !n.file && !(n.t === 'fn' && n.parent))) n.file = np }) })
    await this.loadTree()
    return np
  }
  /** Ağaçtaki dosyanın içeriğini tuvale al: sınıfları tuval biçiminde (sınıf kartı + metot kartları; değişiklikler o dosyaya yazılır),
   * modül düzeyi fonksiyonları onu çağıran fonksiyon kartı olarak. Tuvalde zaten açık olan yeniden eklenmez. Klasörü seçili değilse seçilir. */
  async openFile(path: string, dir: string): Promise<void> {
    const p = this.state.proj; if (!p) return
    if (!p.dirs.some((d) => d === '' || dir === d || dir.startsWith(d + '/'))) await this.toggleDir(dir)
    const mod = path.slice(0, -3).replace(/\//g, '.')
    const classes = this.state.reg.filter((c) => c.module === mod); const fns = this.state.regFns.filter((c) => c.module === mod)
    if (!classes.length && !fns.length) {   // tuvalin kendi dosyası: kartları zaten tuvalde
      const n = this.state.nodes.find((m) => !(m.t === 'fn' && m.parent) && fileOf(m, this.state.nodes) === path)
      if (n) this.focusNode(n.id); else this.toast('Bu dosyada tuvale alınacak sınıf ya da fonksiyon yok')
      return
    }
    const rs = Object.values(rects(this.g))   // yeni kartlar tuvaldekilerin altına dizilir
    const x = rs.length ? Math.min(...rs.map((r) => r.x)) : 0; let y = rs.length ? Math.max(...rs.map((r) => r.y + r.h)) + 80 : 0
    let first: number | null = null; let added = 0
    for (const c of classes) {
      const open = this.state.nodes.find((m) => m.t === 'cls' && m.src?.name === c.name)
      if (open) { first ??= open.id; continue }
      const id = this.state.nid
      this.addNode('reg', undefined, c.name, undefined, { x: x + 24, y: y + 18 })
      await this.regToCanvas(id)
      const cid = this.state.sel; const r = cid !== null && cid !== id ? rects(this.g)[cid] : undefined
      if (cid === null || !r) continue
      first ??= cid; added++; y = r.y + r.h + 80
    }
    fns.forEach((f) => {
      const has = this.state.nodes.find((m) => m.t === 'fn' && !m.parent && m.name === f.name && m.lines.some((l) => 'text' in l && l.text === 'import ' + f.module))
      if (has) { first ??= has.id; return }
      const id = this.state.nid; this.addLib(f, { x: x + 24 + 300 * (added % 4), y: y + 18 + 220 * Math.floor(added / 4) }, f.module); first ??= id; added++
    })
    if (first !== null) this.focusNode(first)
    this.toast(added ? path + ': ' + added + ' öğe tuvale alındı' : path + ' zaten tuvalde')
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
    this.flush(true)
    try { if (root) window.localStorage.setItem(PKEY, JSON.stringify({ root, dirs: [] })); else window.localStorage.removeItem(PKEY) } catch { /* depolama kapalı */ }
    await saveSession(root || null)
    window.location.reload()
  }
  /** Klasörü seçime ekle/çıkar: yalnız seçili klasörlerin sınıfları ve fonksiyonları sol panelde listelenir (tuvale oradan sürüklenir). */
  async toggleDir(dir: string): Promise<void> {
    const p = this.state.proj; if (!p) return
    const proj = { root: p.root, dirs: p.dirs.includes(dir) ? p.dirs.filter((x) => x !== dir) : p.dirs.concat([dir]) }
    this.set({ proj })
    try { window.localStorage.setItem(PKEY, JSON.stringify(proj)) } catch { /* depolama kapalı */ }
    await this.loadRegistry()
    this.saveRemote()
  }
  // ---------- geri al / yinele ----------
  snap(): void { this.set((s) => ({ past: s.past.slice(-99).concat([{ nodes: s.nodes, conns: s.conns }]), future: [] })) }
  /** Geri al / yinele ile içeriği değişen dosya metotları (hazır sınıf tuvalde açılmış) "tuvalde değişti" sayılır: özetleri silinir, böylece
   * tuvaldeki halleri dosyaya yazılır. Yoksa eşitleme, geri alınmak istenen (dosyaya çoktan yazılmış) hali tuvale geri getirirdi. */
  private restored(to: GNode[], cur: GNode[]): GNode[] {
    const key = (n: GNode | undefined, all: GNode[]) => (n && n.t === 'fn'
      ? JSON.stringify([n.name, n.type, n.params, n.lines, n.init ? all.find((c): c is ClsNode => c.t === 'cls' && c.id === n.parent)?.inputs : 0]) : '')
    return to.map((n) => (n.t === 'fn' && n.src && key(n, to) !== key(cur.find((m) => m.id === n.id), cur) ? { ...n, src: { ...n.src, h: '' } } : n))
  }
  undo(): void {
    this.set((s) => {
      if (!s.past.length) return null
      const p = s.past[s.past.length - 1]
      return { nodes: this.restored(p.nodes, s.nodes), conns: p.conns, past: s.past.slice(0, -1), future: [{ nodes: s.nodes, conns: s.conns }].concat(s.future), pend: null, colorFor: null }
    })
  }
  redo(): void {
    this.set((s) => {
      if (!s.future.length) return null
      const p = s.future[0]
      return { nodes: this.restored(p.nodes, s.nodes), conns: p.conns, future: s.future.slice(1), past: s.past.concat([{ nodes: s.nodes, conns: s.conns }]), pend: null, colorFor: null }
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
  leftPad(): number { return this.state.projMenu ? 16 + this.state.leftW : 0 }   // sol panelin tuvalde kapladığı genişlik (16 boşluk + panel)
  rightPad(): number { return this.state.rightW + 32 }   // sağ panellerin tuvalde kapladığı genişlik (panel + iki yanda 16 boşluk)
  /** Yan paneli kenarından sürükleyerek genişlet/daralt (en çok tuvalin yarısı); genişlik tarayıcıda saklanır. */
  resizeStart(e: RMouseEvent, side: 'left' | 'right'): void {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX; const w0 = side === 'left' ? this.state.leftW : this.state.rightW; const max = Math.max(PANEL_MIN, this.fieldSize().w / 2)
    const move = (ev: MouseEvent) => {
      const w = Math.round(Math.min(max, Math.max(PANEL_MIN, w0 + (side === 'left' ? ev.clientX - x0 : x0 - ev.clientX))))
      this.set(side === 'left' ? { leftW: w } : { rightW: w })
    }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      try { window.localStorage.setItem(WKEY, JSON.stringify([this.state.leftW, this.state.rightW])) } catch { /* depolama kapalı */ }
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  /** Hazır sınıfın tuvaldeki ilk kartını seç ve görünümün ortasına getir. */
  focusReg(name: string): void {
    const n = this.state.nodes.find((m) => m.t === 'inst' && m.reg === name); if (!n) { this.toast('Tuvalde kartı yok: sürükleyip bırak'); return }
    this.focusNode(n.id)
  }
  /** Kartı seç ve görünümün ortasına getir. */
  focusNode(id: number): void {
    const s = this.state; const n = nodeById(s.nodes, id); if (!n) return
    const r = rects(this.g)[n.id]; const sz = this.fieldSize(); const lp = this.leftPad(); const k = s.view.k
    this.set({ sel: n.id, sels: [], view: { k, x: lp + (sz.w - lp - this.rightPad()) / 2 - (r.x + r.w / 2) * k, y: sz.h / 2 - (r.y + Math.min(r.h, 300) / 2) * k } })
  }
  fieldSize(): { w: number; h: number } {
    const r = this.field?.getBoundingClientRect(); return { w: r?.width || 1440, h: r?.height || 812 }
  }
  zoomBy(f: number): void { const { w, h } = this.fieldSize(); this.zoomTo((w - this.rightPad()) / 2, h / 2, f) }
  fit(): void {
    const s = this.state; if (!s.nodes.length) return
    const R = rects(this.g); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
    Object.values(R).forEach((r) => { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h) })
    const lp = this.leftPad()
    const sz = this.fieldSize(); const aw = Math.max(300, sz.w - this.rightPad() - 68 - lp), ah = Math.max(300, sz.h - 112)   // 1440×860'ta 1000×700 (artifact)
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
      if (moved) this.set({ box: null }); else this.set({ sels: [], sel: null, dataSel: null })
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
        } else if (sn.t === 'cls') nm = (hp[0] === 'n' ? sn.inputs : sn.props).find((x) => x.id === Number(hp.slice(2)))?.name ?? nm
        const pc = c.t === 'fn' && c.parent != null ? nodeById(ns, c.parent) : undefined
        const inFile = !!pc && pc.t === 'cls' && !!pc.src   // dosyadaki sınıfın metodu: yeni parametre varsayılanlı yazılır (bkz. FnCard)
        list.push({ id: nid, name: nm, type: src.type, ...(inFile ? { rdef: 'None' } : {}) })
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
      if (ev.button !== 0) return   // kablo çekerken orta tuşla kaydırma (ve tekerlekle yakınlaştırma) kabloyu bırakmaz: hedef uzakta olabilir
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
    if (e.shiftKey || e.ctrlKey || e.metaKey) {   // Shift/Ctrl + tık: kartı çoklu seçime ekle ya da çıkar; Ctrl + sürükle: kopyasını çıkar
      e.preventDefault()
      const toggle = () => {
        const st = this.state; const cur = st.sels.length ? st.sels : st.sel !== null ? [st.sel] : []
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : cur.concat([id])
        this.set({ sels: next, sel: next.length === 1 ? next[0] : null, colorFor: null, menuFor: null, wireSel: null })
      }
      if (e.shiftKey) { toggle(); return }
      const sx = e.clientX, sy = e.clientY
      const off = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }
      const mv = (ev: MouseEvent) => { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return; off(); this.dragCopy(id, sx, sy) }   // 5 px: tık ile sürüklemeyi ayırır
      const up = () => { off(); toggle() }
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
      return
    }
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
  /** Çalıştır. Kalıcı oturum (Jupyter gibi): nesneler sunucuda bellekte kalır. 'all' oturumu baştan başlatıp her şeyi çalıştırır; bir kartın ▶'ı
   * yalnız o adımı (ve henüz çalışmamış bağımlılıklarını) canlı nesneler üstünde çalıştırır. `call`: örnek kartında yalnız bu metodu çağır.
   * Oturum sürüyorsa önceki adımların değerleri ekranda kalır, yenileri üstüne yazılır. */
  async runNow(root: 'all' | number, call?: number): Promise<void> {
    const s = this.state; const scope = root === 'all' ? null : upstream(root, s.nodes, s.conns); const sg = sig(s.nodes, s.conns)
    this.set({ running: true })
    const r = await fetchRun(s.nodes, s.conns, s.proj, scope ? Object.keys(scope).map(Number) : null, root === 'all' ? undefined : root, call)
    if (!r.ok) { this.set({ running: false, ran: null, runErr: r.msg, live: r.msg.includes('oturum sıfırlandı') ? 0 : this.state.live }); this.toast('Çalıştırılamadı'); return }
    const ss = r.session; const prev = this.state.ran
    let resp = r; let sc = scope
    if (ss && prev && root !== 'all' && !ss.restarted) {
      resp = { ...r, values: { ...prev.resp.values, ...r.values }, fns: { ...prev.resp.fns, ...r.fns }, objs: { ...prev.resp.objs, ...r.objs },
        errs: prev.resp.errs.filter((e) => !ss.ran.includes(e.node)).concat(r.errs) }
      sc = prev.scope && scope ? { ...prev.scope, ...scope } : null
    }
    this.set({ running: false, runErr: null, live: ss ? ss.live : 0, ran: { root, scope: sc, sig: sg, resp } })
    if (ss && ss.restarted) this.toast('Oturum yeniden başlatıldı: ' + ss.restarted)
  }
  clearRun(): void { this.set({ ran: null, runErr: null }) }
  /** Oturumu kapat: bellekteki nesneler silinir, değerler temizlenir. */
  async resetSession(): Promise<void> {
    await resetKernel(this.state.proj ? this.state.proj.root : null)
    this.set({ ran: null, runErr: null, live: 0 })
    this.toast('Oturum sıfırlandı: nesneler bellekten silindi')
  }

  // ---------- kopyala / yapıştır ----------
  private clip: { nodes: GNode[]; conns: Conn[]; n: number } | null = null
  /** Kopyalanacak kartlar (sınıf metot kartlarıyla gelir) ve aralarındaki kablolar. Tanımı dosyada duran sınıf kopyalanmaz (aynı sınıf iki kez olmaz). */
  private pick(ids: number[]): { nodes: GNode[]; conns: Conn[] } {
    const s = this.state; const set = new Set<number>()
    ids.forEach((i) => {
      const n = nodeById(s.nodes, i); if (!n || (n.t === 'cls' && n.src)) return
      set.add(i); if (n.t === 'cls') s.nodes.forEach((m) => { if (m.t === 'fn' && m.parent === i) set.add(m.id) })
    })
    const of = (k: string) => Number(k.split('|')[0])
    return structuredClone({ nodes: s.nodes.filter((n) => set.has(n.id)), conns: s.conns.filter((c) => set.has(of(c.from)) && set.has(of(c.to))) })
  }
  /** Kopyaları tuvale ekler (yeni kimlik ve adlarla; aralarındaki kablolar da kopyalanır), onları seçer; üst düzey kopyaların kimliklerini döndürür.
   * Sınıfı kopyalanmayan metot aynı sınıfta, sınıfı kopyalanmayan örnek aynı sınıfın yeni örneği olur. */
  private addCopies(src: { nodes: GNode[]; conns: Conn[] }, dx: number, dy: number): number[] {
    let out: number[] = []
    this.mut((ns, cs, nid) => {
      let k = 0; const map = new Map<number, number>(); const nw = (old: number) => { const v = nid * 1000 + k++; map.set(old, v); return v }
      const has = (i: number | null | undefined) => i != null && ns.some((m) => m.id === i)
      const copies = structuredClone(src.nodes).filter((n) => !(n.t === 'inst' && n.cls != null && !src.nodes.some((m) => m.id === n.cls) && !has(n.cls)))
      const inSet = new Set(copies.map((n) => n.id))
      const names = new Set(ns.map((n) => n.name))
      const uniq = (name: string) => { const b = name.replace(/\d+$/, ''); let i = 2; while (names.has(b + i)) i++; names.add(b + i); return b + i }
      copies.forEach((n) => {   // 1: yeni kimlikler (kart + parametre / satır / girdi / özellik)
        nw(n.id)
        if (n.t === 'cls') { n.inputs.forEach((p) => nw(p.id)); n.props.forEach((p) => nw(p.id)) }
        if (n.t === 'fn') { n.params.forEach((p) => nw(p.id)); n.lines.forEach((l) => nw(l.id)) }
      })
      const re = (i: number) => map.get(i) ?? i
      copies.forEach((n) => {   // 2: kimlikleri ve birbirlerine göndermeleri yenile
        const kid = n.t === 'fn' && n.parent != null && inSet.has(n.parent)   // sınıfıyla kopyalanan metot: adı ve sınıf içindeki yeri aynı kalır
        n.id = re(n.id)
        if (!kid) { n.x += dx; n.y += dy; n.name = uniq(n.name) }
        if (n.t === 'cls') { n.inputs.forEach((p) => { p.id = re(p.id) }); n.props.forEach((p) => { p.id = re(p.id) }) }
        if (n.t === 'inst' && n.cls != null) n.cls = re(n.cls)
        if (n.t === 'fn') {
          if (n.parent != null) n.parent = kid ? re(n.parent) : has(n.parent) ? n.parent : null
          n.params.forEach((p) => { p.id = re(p.id) })
          n.lines.forEach((l) => { l.id = re(l.id); if (l.k === 'b' && l.ref.t === 'node') l.ref.id = re(l.ref.id) })
          if (!kid) out.push(n.id)
        } else out.push(n.id)
        ns.push(n)
      })
      const rk = (key: string) => key.replace(/\d+/g, (d) => String(re(Number(d))))
      src.conns.forEach((c) => { cs.push({ id: nid * 1000 + k++, from: rk(c.from), to: rk(c.to) }) })
      return { sel: out.length === 1 ? out[0] : null }
    })
    out = out.filter((i) => nodeById(this.state.nodes, i))
    this.set({ sels: out.length > 1 ? out : [] })
    return out
  }
  /** Seçili kartları panoya al (Ctrl+C). Kopyalanacak kart yoksa false. */
  copySel(): boolean {
    const s = this.state; const p = this.pick(s.sels.length ? s.sels : s.sel !== null ? [s.sel] : [])
    if (!p.nodes.length) return false
    this.clip = { ...p, n: 0 }
    this.toast(p.nodes.filter((n) => !(n.t === 'fn' && n.parent != null && p.nodes.some((m) => m.id === n.parent))).length + ' kart kopyalandı · Ctrl+V ile yapıştır')
    return true
  }
  /** Panodaki kartları yapıştır (Ctrl+V): her yapıştırma bir öncekinin biraz sağ altına. */
  paste(): boolean {
    if (!this.clip) return false
    this.clip.n++
    this.addCopies(this.clip, 40 * this.clip.n, 40 * this.clip.n)
    return true
  }
  /** Ctrl ile sürükleme: kartın (çoklu seçimin içindeyse seçimin) kopyası çıkar ve fareyle taşınır; kopyalama ile taşıma tek geri alma adımıdır. */
  private dragCopy(id: number, sx: number, sy: number): void {
    const cur = this.state.sels.includes(id) ? this.state.sels : [id]
    const ids = this.addCopies(this.pick(cur), 0, 0); if (!ids.length) return
    const sc = this.state.view.k; const o: Record<number, { x: number; y: number }> = {}
    this.state.nodes.forEach((m) => { if (ids.includes(m.id)) o[m.id] = { x: m.x, y: m.y } })
    const mv = (ev: MouseEvent) => this.set((s) => ({ dragging: true, nodes: s.nodes.map((m) => (o[m.id] ? { ...m, x: o[m.id].x + (ev.clientX - sx) / sc, y: o[m.id].y + (ev.clientY - sy) / sc } : m)) }))
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); this.set({ dragging: false }); if (ids.length === 1) this.adopt(ids[0]) }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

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
  addNode(t: 'cls' | 'fn' | 'inp' | 'reg' | 'view', kind?: InpNode['kind'], name?: string, value?: string, at?: { x: number; y: number }): void {
    const v = this.state.view, ox = (this.leftPad() + 100 - v.x) / v.k, oy = (70 - v.y) / v.k
    const id = this.state.nid
    this.mut((ns, _cs, nid) => {
      const k = ns.length % 6; const base = { id: nid, x: ox + 36 * k, y: oy + 36 * k }
      const dx = t === 'cls' || t === 'reg' ? 260 : t === 'fn' ? 380 : 0   // türe göre varsayılan sütun
      const pos = at ? { x: at.x - 24, y: at.y - 18 } : { x: base.x + dx, y: base.y }   // bırakılan yer: imleç başlığın üstünde kalır
      if (t === 'cls') ns.push({ ...base, ...pos, t: 'cls', name: 'YeniSinif' + nid, inputs: [], props: [] })
      else if (t === 'fn') ns.push({ ...base, ...pos, t: 'fn', name: 'fonksiyon' + nid, type: 'text', params: [], lines: [{ id: nid + 1, text: 'pass' }] })
      else if (t === 'inp') ns.push({ ...base, ...pos, t: 'inp', kind: kind as InpNode['kind'], name: name as string, value: value as string })
      else if (t === 'view') ns.push({ ...base, ...pos, t: 'view', name: 'goruntule' + nid })
      else {
        const nm = name as string; const cnt = ns.filter((m) => m.t === 'inst' && m.reg === nm).length + 1
        ns.push({ ...base, ...pos, t: 'inst', reg: nm, name: idfn(nm).toLowerCase() + cnt } as InstNode)
      }
      return { sel: nid }
    })
    if (at && t === 'fn') this.adopt(id)   // sınıfın içine bırakılan fonksiyon o sınıfın metodu olur
  }
}
