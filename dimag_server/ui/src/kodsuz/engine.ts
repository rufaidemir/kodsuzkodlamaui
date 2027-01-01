// Saf fonksiyonlar: yerleşim (sabit ölçüler), tutamaçlar, geçerlilik, sıralama, değer biçimleme.
// Artifact (Main.dc.html) ile birebir; yalnız bağımlılık `this.cc` yerine açık `G.conns` olarak verilir.
import type {
  Asg, BlockLine, ClsInfo, ClsNode, Conn, FnNode, GNode, Hd, InpNode, InstNode, Kind, Line, LineBox, PortItem, Ports, Rect,
  RegClass, RegPart, TextLine, V,
} from './types.ts'

/** Yerleşimin bağlı olduğu tüm girdi: düğümler, kablolar, hazır sınıf kaydı. */
export interface G { nodes: GNode[]; conns: Conn[]; reg: RegClass[] }

export const KIND: Record<Kind, { label: string; type: Kind; icon: string; ph: string }> = {
  text: { label: 'Metin', type: 'text', icon: 'text', ph: 'metin' },
  int: { label: 'Tam sayı', type: 'int', icon: 'hash', ph: '0' },
  float: { label: 'Ondalık', type: 'float', icon: 'float', ph: '0.0' },
  list: { label: 'Liste', type: 'list', icon: 'list', ph: '1, 2, 3' },
}
export const BASE_TYPES = ['text', 'int', 'float', 'list']
export const COLORS = ['#4c6ef5', '#2f9e44', '#f59f00', '#e8553d', '#2f9e8f', '#ae3ec9', '#12b886']
/** Renk seçicideki hazır renkler (kartlar ve gruplar için ortak); satır başına 8. */
export const PALETTE = [
  '#e8553d', '#f76707', '#f59f00', '#74b816', '#2f9e44', '#12b886', '#2f9e8f', '#15aabf',
  '#228be6', '#4c6ef5', '#7048e8', '#ae3ec9', '#e64980', '#8d6e63', '#868e96', '#495057',
]
export const OPS = {
  mul: { label: 'a × b', ins: ['a', 'b'], out: 'float' },
  add: { label: 'a + b', ins: ['a', 'b'], out: 'float' },
  matmul: { label: 'A @ B', ins: ['A', 'B'], out: 'list' },
} as const

export const isFn = (n: GNode | undefined): n is FnNode => !!n && n.t === 'fn'
export const isCls = (n: GNode | undefined): n is ClsNode => !!n && n.t === 'cls'
export const isInp = (n: GNode | undefined): n is InpNode => !!n && n.t === 'inp'
export const isInst = (n: GNode | undefined): n is InstNode => !!n && n.t === 'inst'
export const isBlock = (l: Line): l is BlockLine => l.k === 'b'
export const nodeById = (nodes: GNode[], id: number | null | undefined): GNode | undefined => nodes.find((m) => m.id === id)
export const nodeKey = (key: string): number => Number(key.split('|')[0])
export const idfn = (n: string | undefined): string => String(n || '').trim().replace(/\s+/g, '_') || '_'

export function defColor(n: GNode): string { return n.color || (n.t === 'cls' ? '#4c6ef5' : n.t === 'inst' ? '#7048e8' : n.t === 'view' ? '#f59f00' : '#2f9e44') }
export function methodsOf(c: ClsNode, nodes: GNode[]): FnNode[] { return nodes.filter((m): m is FnNode => m.t === 'fn' && m.parent === c.id && !m.init) }

/** Örnek düğümünün sınıf imzası; sınıf bulunamazsa (silinmiş) null. */
export function clsInfo(n: InstNode, nodes: GNode[], reg: RegClass[]): ClsInfo | null {
  if (n.reg) { const c = reg.find((x) => x.name === n.reg); return c ? { name: c.name, reg: true, file: c.module.replace(/\./g, '/') + '.py', inputs: c.inputs, props: c.props, methods: c.methods, parts: c.parts } : null }
  const c = nodeById(nodes, n.cls)
  return isCls(c) ? { name: c.name, reg: false, inputs: c.inputs, props: c.props, methods: methodsOf(c, nodes) } : null
}

/** Tür rozeti döngüsü: text → int → float → list → (grafik sınıfları) → (hazır sınıflar) → text. */
export function typeCycle(cur: string, g: G): string {
  const names: string[] = [...BASE_TYPES]
  g.nodes.forEach((n) => { if (n.t === 'cls' && n.name && !names.includes(n.name)) names.push(n.name) })
  const add = (t: string) => { if (t && t !== '*' && !names.includes(t)) names.push(t) }
  g.reg.forEach((c) => {
    add(c.name)
    ;[...c.inputs, ...c.props].forEach((p) => add(p.type))
    c.methods.forEach((m) => { add(m.type); m.params.forEach((p) => add(p.type)) })
  })
  const i = names.indexOf(cur)
  return i < 0 ? 'text' : names[(i + 1) % names.length]
}

// ---------------- yerleşim ----------------
export const outBlock = (n: ClsNode): number => 32 + (n.props.length ? 30 * n.props.length : 26)
export const minW = (n: GNode): number => (n.t === 'inp' ? 150 : n.t === 'cls' ? 570 : n.t === 'view' ? 160 : 220)

export function asg(text: string | undefined): Asg | null {
  const m = /^\s*([A-Za-z_]\w*)(?:\s*:\s*[^=]+?)?\s*=(?!=)\s*(.+)$/.exec(String(text || ''))
  if (!m || /^(return|if|for|while|def|class|elif|else|import|from|print)$/.test(m[1])) return null
  const v = m[2].trim(); let type = '*'
  if (/^(f?["']).*["']$/.test(v)) type = 'text'
  else if (/^-?\d+$/.test(v)) type = 'int'
  else if (/^-?\d*\.\d+$/.test(v)) type = 'float'
  else if (/^\[.*\]$/.test(v)) type = 'list'
  return { name: m[1], type }
}

export function ports(l: BlockLine, nodes: GNode[]): Ports {
  const r = l.ref
  if (r.t === 'op') {
    const o = OPS[r.op]
    return { label: o.label, icon: 'hash', prim: { key: 'out', type: o.out }, list: o.ins.map((k) => ({ key: k, name: k, type: '*', dir: 'in' as const })), preview: [] }
  }
  const t = nodeById(nodes, r.id)
  if (!t) return { label: '(silinmiş öğe)', icon: 'x', prim: null, list: [], preview: [] }
  if (t.t === 'fn') {
    return {
      label: t.name + '()', icon: 'bolt', prim: { key: 'ret', type: t.type },
      list: t.params.map((p) => ({ key: 'p' + p.id, name: p.name, type: p.type, dir: 'in' as const })),
      preview: t.lines.map((x) => (isBlock(x) ? '· ' + ports(x, nodes).label : x.text)).filter((x) => x),
    }
  }
  if (t.t === 'cls') {
    return {
      label: t.name + '(…)', icon: 'box', prim: null,
      list: t.inputs.map((p): PortItem => ({ key: 'i' + p.id, name: p.name, type: p.type, dir: 'in' }))
        .concat(t.props.map((p): PortItem => ({ key: 'o' + p.id, name: p.name, type: p.type, dir: 'out' }))),
      preview: ['__init__(' + t.inputs.map((p) => p.name).join(', ') + ')'].concat(t.props.map((p) => '→ ' + p.name)),
    }
  }
  if (t.t === 'inp') return { label: t.name, icon: KIND[t.kind].icon, prim: { key: 'v', type: KIND[t.kind].type }, list: [], preview: [String(t.value || '')] }
  return { label: t.name, icon: 'box', prim: null, list: [], preview: [] }
}

export function lineLayout(n: FnNode, g: G): LineBox[] {
  let y = 0
  return n.lines.map((l): LineBox => {
    if (!isBlock(l)) { const o: LineBox = { l, y, h: 28, t: true, out: asg(l.text) }; y += 28; return o }
    const P = ports(l, g.nodes); const isOp = l.ref.t === 'op'
    const used = (pk: string) => g.conns.some((c) => c.from === n.id + '|b:' + l.id + ':' + pk || c.to === n.id + '|b:' + l.id + ':' + pk)
    const vis = P.list.filter((p) => isOp || l.open || used(p.key)); const pre = l.open ? P.preview : []
    const h = 30 + 22 * vis.length + (pre.length ? pre.length * 20 + 8 : 0) + 4
    const o: LineBox = { l, y, h, vis, prim: P.prim, label: P.label, icon: P.icon, pre, t: false }; y += h; return o
  })
}
export const linesH = (n: FnNode, g: G): number => (n.fold ? 0 : lineLayout(n, g).reduce((a, o) => a + o.h, 0))   // gizliyken yerinde 28'lik özet satırı durur (bkz. minH)

/** Hazır sınıf kartının kaynak kodu bölümünün yüksekliği (açık kartta port satırlarının altında); ölçüler kodsuz.css'teki .mm-src* ile aynıdır:
 * bölüm başlığı 32, her parça 6 boşluk + 26 başlık (+ ilişkileri varsa 18'lik satır); kodu açık parçada ayrıca satır başına 16 + 20 iç boşluk. */
export const partRel = (p: RegPart): boolean => !!(p.reads?.length || p.writes?.length || p.uses?.length)
export const partKey = (p: RegPart): string => p.kind + ':' + p.name
export const partCodeH = (p: RegPart): number => 16 * p.code.split('\n').length + 20
export function srcH(parts: RegPart[], open: string[]): number { return 32 + parts.reduce((a, p) => a + 6 + 26 + (partRel(p) ? 18 : 0) + (open.includes(partKey(p)) ? partCodeH(p) : 0), 0) }

export function minH(n: GNode, g: G): number {
  if (n.t === 'inp' || n.t === 'view') return 141
  if (n.t === 'inst') {
    const c = clsInfo(n, g.nodes, g.reg); if (!c) return 120
    return 62.5 + 36 * c.inputs.length + 32 + (c.props.length ? 30 * c.props.length : 26) + 32
      + (c.methods.length ? c.methods.reduce((a, m) => a + 30 + 30 * m.params.length, 0) : 26) + (n.open && c.parts?.length ? srcH(c.parts, n.src ?? []) : 0) + 12.5
  }
  if (n.t === 'fn' && n.init) return 62.5 + 32 + Math.max(linesH(n, g), 28) + 12.5
  if (n.t === 'fn') return 62.5 + 36 * (n.params.length + 1) + 32 + Math.max(linesH(n, g), 28) + 62 + 12.5
  return 84.5 + Math.max(36 * (n.inputs.length + 1), 120) + outBlock(n) + 12.5
}

export function eff(n: GNode, g: G): { w: number; h: number } {
  const dw = n.t === 'cls' ? 700 : n.t === 'fn' ? 260 : n.t === 'inst' ? (n.open ? 560 : 280) : n.t === 'view' ? 260 : 200
  let w = Math.max(n.w || dw, minW(n)); const mh = minH(n, g)
  let h = n.h !== undefined ? n.h : mh + (n.t === 'fn' ? 20 : 0)
  if (n.t === 'cls') {
    g.nodes.forEach((k) => {
      if (k.t === 'fn' && k.parent === n.id) { const ke = eff(k, g); w = Math.max(w, k.x + ke.w + 364); h = Math.max(h, 84.5 + k.y + ke.h + 2 + outBlock(n) + 12.5) }
    })
  }
  return { w, h: Math.max(h, mh) }
}

export function rects(g: G): Record<number, Rect> {
  const R: Record<number, Rect> = {}
  const place = (n: GNode): Rect => {
    if (R[n.id]) return R[n.id]
    const e = eff(n, g); let x = n.x, y = n.y
    const p = n.t === 'fn' && n.parent ? nodeById(g.nodes, n.parent) : undefined
    if (p) { const pr = place(p); x = (pr.ao as NonNullable<Rect['ao']>).x + n.x; y = (pr.ao as NonNullable<Rect['ao']>).y + n.y }
    const r: Rect = { x, y, w: e.w, h: e.h }
    if (n.t === 'cls') r.ao = { x: x + 348.5, y: y + 85.5, w: e.w - 364, h: e.h - 97 - outBlock(n) - 2 }
    R[n.id] = r; return r
  }
  g.nodes.forEach(place)
  return R
}

export function layout(g: G): Record<string, Hd> {
  const H: Record<string, Hd> = {}; const R = rects(g)
  g.nodes.forEach((n) => {
    const r = R[n.id]
    if (n.t === 'view') { H[n.id + '|v'] = { x: r.x, y: r.y + 73.5, type: '*', dir: 'in', node: n.id }; return }
    if (n.t === 'inp') { H[n.id + '|o'] = { x: r.x + r.w, y: r.y + 73.5, type: KIND[n.kind].type, dir: 'out', node: n.id }; return }
    if (n.t === 'inst') {
      const c = clsInfo(n, g.nodes, g.reg); if (!c) return
      H[n.id + '|s'] = { x: r.x + r.w, y: r.y + 15, type: c.name, dir: 'out', node: n.id }
      let y = 62.5
      c.inputs.forEach((p, k) => { H[n.id + '|i:' + p.id] = { x: r.x, y: r.y + y + 36 * k + 16, type: p.type, dir: 'in', node: n.id } })
      y += 36 * c.inputs.length + 32
      c.props.forEach((p, k) => { H[n.id + '|p:' + p.id] = { x: r.x + r.w, y: r.y + y + 30 * k + 15, type: p.type, dir: 'out', node: n.id } })
      y += (c.props.length ? 30 * c.props.length : 26) + 32
      c.methods.forEach((m) => {
        H[n.id + '|m' + m.id] = { x: r.x + r.w, y: r.y + y + 15, type: m.type, dir: 'out', node: n.id }
        m.params.forEach((p, k) => { H[n.id + '|a' + m.id + '_' + p.id] = { x: r.x, y: r.y + y + 30 + 30 * k + 15, type: p.type, dir: 'in', node: n.id } })
        y += 30 + 30 * m.params.length
      })
      return
    }
    if (n.t === 'cls') {
      n.inputs.forEach((p, k) => {
        H[n.id + '|i:' + p.id] = { x: r.x, y: r.y + 84.5 + 36 * k + 16, type: p.type, dir: 'in', node: n.id }
        H[n.id + '|n:' + p.id] = { x: r.x + 330, y: r.y + 84.5 + 36 * k + 16, type: p.type, dir: 'out', node: n.id }
      })
      H[n.id + '|add'] = { x: r.x, y: r.y + 84.5 + 36 * n.inputs.length + 16, type: '*', dir: 'in', node: n.id }
      const ps = r.h - 12.5 - (n.props.length ? 30 * n.props.length : 26)
      n.props.forEach((p, k) => { H[n.id + '|p:' + p.id] = { x: r.x + r.w, y: r.y + ps + 30 * k + 15, type: p.type, dir: 'out', node: n.id } })
      return
    }
    if (!n.init) {
      n.params.forEach((p, k) => { H[n.id + '|a:' + p.id] = { x: r.x, y: r.y + 62.5 + 36 * k + 16, type: p.type, dir: 'in', node: n.id } })
      H[n.id + '|add'] = { x: r.x, y: r.y + 62.5 + 36 * n.params.length + 16, type: '*', dir: 'in', node: n.id }
      H[n.id + '|r'] = { x: r.x + r.w, y: r.y + r.h - 12.5 - 15, type: n.type, dir: 'out', node: n.id }
    }
    const base = r.y + 62.5 + (n.init ? 0 : 36 * (n.params.length + 1)) + 32
    lineLayout(n, g).forEach((o) => {
      const pre = n.id + '|b:' + o.l.id + ':'
      if (n.fold) {   // satırlar gizli: tutamaçları özet satırında toplanır (kabloları kopmasın)
        if (o.t) { if (o.out) H[pre + 'out'] = { x: r.x + r.w, y: base + 14, type: o.out.type, dir: 'out', node: n.id }; return }
        if (o.prim) H[pre + o.prim.key] = { x: r.x + r.w, y: base + 14, type: o.prim.type, dir: 'out', node: n.id }
        o.vis.forEach((p) => { H[pre + p.key] = { x: p.dir === 'out' ? r.x + r.w : r.x, y: base + 14, type: p.type, dir: p.dir, node: n.id } })
        return
      }
      if (o.t) { if (o.out) H[pre + 'out'] = { x: r.x + r.w, y: base + o.y + 14, type: o.out.type, dir: 'out', node: n.id }; return }
      if (o.prim) H[pre + o.prim.key] = { x: r.x + r.w, y: base + o.y + 15, type: o.prim.type, dir: 'out', node: n.id }
      o.vis.forEach((p, j) => { H[pre + p.key] = { x: p.dir === 'out' ? r.x + r.w : r.x, y: base + o.y + 30 + 22 * j + 11, type: p.type, dir: p.dir, node: n.id } })
    })
  })
  return H
}

// ---------------- ilişki çizgileri ----------------
/** Sınıfın içindeki ilişkiler, kod satırlarının metninden okunur (yalnız görseldir; koda etkisi yok):
 *  param — parametre (metotta) ya da sınıf girdisi (__init__'te) → onu kullanan satır
 *  call  — `self.metot` geçen satır → o metodun kartı
 *  write — `self.ozellik = …` yazan satır → sınıfın o çıktısı */
/** `val`: çizginin taşıdığı değerin çalıştırma sonucundaki yeri — 'key': değer anahtarları (ilk bulunan; ör. `12|p:3`), 'arg': fonksiyonun i. parametresi,
 * 'ret': dönüşü. */
export interface RelWire {
  key: string; kind: 'param' | 'call' | 'write'; d: string; mx: number; my: number; from: string; to: string
  a: number; b: number   // bağladığı iki kartın kimliği (kart seçilince onunla ilgili çizgiler öne çıkar)
  label: string          // çizginin üstünde gösterilen kısa ad: taşınan parametre / özellik
  val: { k: 'key'; keys: string[] } | { k: 'arg'; fid: number; i: number } | { k: 'ret'; fid: number }
}
/** Satırdaki `self.ad` geçişleri: [1] ad, [2] doluysa satır o ada atama yapıyor. */
export const selfRefs = (text: string): IterableIterator<RegExpMatchArray> => text.matchAll(/self\.(\w+)(\s*(?::[^=]+)?[-+*/|&%]?=(?!=))?/g)

/** Sınıfın metot kartlarını ilişkilerine göre dizer (konumları yerinde değiştirir):
 *  - sütunlar çağrı sırasını izler: çağıran solda, çağrılan sağında (çağrı çizgileri soldan sağa akar); `__init__` en başta (girdilerin yanında)
 *  - sütun içinde üstten alta: sınıf çıktısına az yazandan çok yazana (çok yazan, alttaki çıktılara yakın durur); eşitlikte çok bağlantılı olan üstte
 *  - bir katman çok uzarsa yan yana sütunlara bölünür (sınıf kartı kareye yakın kalsın) */
export function arrangeClass(cls: ClsNode, g: G): void {
  const fns = g.nodes.filter((m): m is FnNode => m.t === 'fn' && m.parent === cls.id); if (!fns.length) return
  const calls = new Map<FnNode, Set<FnNode>>(); const callers = new Map<FnNode, Set<FnNode>>(); const writes = new Map<FnNode, number>()
  fns.forEach((f) => { calls.set(f, new Set()); callers.set(f, new Set()); writes.set(f, 0) })
  fns.forEach((f) => f.lines.forEach((l) => {
    if (l.k === 'b') return
    for (const m of selfRefs(l.text)) {
      const k = fns.find((x) => x !== f && !x.init && x.name === m[1])
      if (k) { (calls.get(f) as Set<FnNode>).add(k); (callers.get(k) as Set<FnNode>).add(f) }
      if (m[2] && cls.props.some((p) => p.name === m[1])) writes.set(f, (writes.get(f) as number) + 1)
    }
  }))
  const depth = new Map<FnNode, number>(); const busy = new Set<FnNode>()
  const dep = (f: FnNode): number => {   // en uzun çağrı zinciri; döngüde geri kenar sayılmaz
    const d0 = depth.get(f); if (d0 !== undefined) return d0
    if (busy.has(f)) return -1
    busy.add(f); let d = 0
    ;(callers.get(f) as Set<FnNode>).forEach((c) => { d = Math.max(d, dep(c) + 1) })
    busy.delete(f); depth.set(f, d); return d
  }
  const links = (f: FnNode) => (calls.get(f) as Set<FnNode>).size + (callers.get(f) as Set<FnNode>).size + (writes.get(f) as number) + (f.init ? cls.inputs.length : 0)
  const order = [...fns].sort((a, b) => dep(a) - dep(b) || Number(!!b.init) - Number(!!a.init) || (writes.get(a) as number) - (writes.get(b) as number) || links(b) - links(a))
  const hs = new Map(fns.map((f) => [f, eff(f, g).h])); const total = fns.reduce((a, f) => a + (hs.get(f) as number) + 16, 0)
  const colH = Math.max(Math.max(...hs.values()) + 16, total / Math.ceil(Math.sqrt(fns.length)))
  const cw = Math.max(...fns.map((f) => eff(f, g).w)) + 68   // sütun arası: basamaklı çizgilerin dikey şeritleri (6 şerit) için boşluk
  let col = -1, y = 0, layer = -1
  order.forEach((f) => {
    const h = (hs.get(f) as number) + 16
    if (dep(f) !== layer || y + h > colH) { col++; y = 0; layer = dep(f) }
    f.x = 12 + col * cw; f.y = 12 + y; y += h
  })
}
const reEsc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** `self.metot(` çağrısının bağımsız değişkenleri (üst düzey virgüllerden bölünür); `at`: açılış parantezinin dizini. Parantez kapanmıyorsa null. */
function callArgs(text: string, at: number): string[] | null {
  const out: string[] = []; let depth = 0, cur = '', q = ''
  for (let i = at; i < text.length; i++) {
    const ch = text[i]
    if (q) { cur += ch; if (ch === q && text[i - 1] !== '\\') q = ''; continue }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue }
    if ('([{'.includes(ch)) { if (depth++) cur += ch; continue }
    if (')]}'.includes(ch)) { if (--depth === 0) { if (cur.trim()) out.push(cur.trim()); return out } cur += ch; continue }
    if (ch === ',' && depth === 1) { out.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  return null
}

export function relWires(g: G, H: Record<string, Hd>, R: Record<number, Rect>): RelWire[] {
  const out: RelWire[] = []; const seen = new Set<string>()
  // Çizgiler basamaklıdır (yatay–dikey–yatay, köşeleri yuvarlak). `lane`: dikey parçanın hedefin kaç şerit solunda duracağı
  // (aynı hedef sütununa giden çizgiler üst üste binmesin).
  // Şerit verilmezse hedef sütununa giren her çizgi sıradaki şeridi alır: farklı kaynaklardan gelen dikey parçalar üst üste binip tek çizgi gibi görünmez.
  const lanes = new Map<number, number>()
  const add = (kind: RelWire['kind'], a: number, b: number, label: string, x1: number, y1: number, x2: number, y2: number, from: string, to: string, val: RelWire['val'], lane?: number) => {
    const key = kind + ':' + [x1, y1, x2, y2].map(Math.round).join(','); if (seen.has(key)) return
    seen.add(key)
    if (lane === undefined) { const k = Math.round(x2); lane = lanes.get(k) ?? 0; lanes.set(k, (lane + 1) % 6) }
    let pts: number[][]
    if (x1 === x2) pts = [[x1, y1], [x1 - 10 - 5 * lane, y1], [x1 - 10 - 5 * lane, y2], [x2, y2]]   // param (metotta): iki ucu da kartın sol kenarında, soldan dolaşır
    else if (x2 - 12 - 8 * lane > x1 + 8) { const mx = x2 - 12 - 8 * lane; pts = [[x1, y1], [mx, y1], [mx, y2], [x2, y2]] }
    else { const yb = y2 - 23; pts = [[x1, y1], [x1 + 10, y1], [x1 + 10, yb], [x2 - 10, yb], [x2 - 10, y2], [x2, y2]] }   // hedef solda: kartının üstünden dolaşır
    const m = Math.floor(pts.length / 2)
    out.push({ key, kind, d: roundPath(pts, 5), mx: (pts[m - 1][0] + pts[m][0]) / 2, my: (pts[m - 1][1] + pts[m][1]) / 2, from, to, val, a, b, label })
  }
  g.nodes.forEach((c) => {
    if (c.t !== 'cls') return
    const fns = g.nodes.filter((m): m is FnNode => m.t === 'fn' && m.parent === c.id)
    const holders = [c.id, ...g.nodes.filter((m) => m.t === 'inst' && m.cls === c.id).map((m) => m.id)]   // özelliğin değeri: sınıf kartının kendi örneği ya da örnek kartları
    fns.forEach((f) => {
      const r = R[f.id]; if (!r) return
      const base = r.y + 62.5 + (f.init ? 0 : 36 * (f.params.length + 1)) + 32
      const fname = c.name + '.' + (f.init ? '__init__' : f.name)
      const ps = (f.init ? c.inputs : f.params).map((p, i) => ({
        p, h: H[(f.init ? c.id + '|n:' : f.id + '|a:') + p.id], re: new RegExp('(?<![\\w.])' + reEsc(p.name) + '(?!\\w)'),
        val: { k: 'arg', fid: f.id, i } as RelWire['val'],   // __init__ de çağrısı kaydedilen bir fonksiyondur: i. girdi = i. bağımsız değişken
      })).filter((p) => p.h)
      // değişkenin tanımlandığı satırın çıkışı: çağrıya o değişken veriliyorsa çizgi çağrı satırından değil, değerin üretildiği bu çıkıştan başlar
      const defs = new Map<string, { x: number; y: number; li: number }>()
      lineLayout(f, g).forEach((o, li) => {
        if (!o.t) return
        const text = (o.l as TextLine).text; const y = base + (f.fold ? 0 : o.y) + 14; const here = fname + ' · satır ' + (li + 1)
        ps.forEach((p, pi) => { if (p.re.test(text)) add('param', f.init ? c.id : f.id, f.id, p.p.name, p.h.x, p.h.y, r.x, y, (f.init ? c.name + ' girdisi ' : 'parametre ') + p.p.name, here, p.val, f.init ? undefined : pi) })
        for (const m of selfRefs(text)) {
          const callee = fns.find((k) => k !== f && !k.init && k.name === m[1])
          if (callee && R[callee.id]) {
            // çağrıdaki her bağımsız değişken, çağrılan metodun o parametresinin kutucuğuna bağlanır; parametresizse kartın başlığına
            const open = (m.index ?? 0) + m[0].length
            const args = text[open] === '(' ? callArgs(text, open) ?? [] : []
            let pos = 0, hit = false
            args.forEach((a) => {
              const kw = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(a)
              const pi = kw ? callee.params.findIndex((p) => p.name === kw[1]) : pos++
              const p = callee.params[pi]; const ph = p ? H[callee.id + '|a:' + p.id] : undefined
              if (p && ph) {
                hit = true
                const v = kw ? a.slice(kw[0].length).trim() : a; const d = /^[A-Za-z_]\w*$/.test(v) ? defs.get(v) : undefined
                add('call', f.id, callee.id, v + ' → ' + p.name, d ? d.x : r.x + r.w, d ? d.y : y, ph.x, ph.y,
                  d ? fname + ' · satır ' + (d.li + 1) + ' · ' + v : here + ' · ' + a, c.name + '.' + callee.name + ' parametresi ' + p.name, { k: 'arg', fid: callee.id, i: pi })
              }
            })
            if (!hit) add('call', f.id, callee.id, callee.name + '()', r.x + r.w, y, R[callee.id].x, R[callee.id].y + 15, here, c.name + '.' + callee.name + ' (dönüşü)', { k: 'ret', fid: callee.id })
          }
          const prop = m[2] ? c.props.find((p) => p.name === m[1]) : undefined
          const ph = prop ? H[c.id + '|p:' + prop.id] : undefined
          if (ph && prop) add('write', f.id, c.id, prop.name, r.x + r.w, y, ph.x, ph.y, here, c.name + ' çıktısı ' + prop.name, { k: 'key', keys: holders.map((id) => id + '|p:' + prop.id) }, c.props.indexOf(prop))
        }
        const oh = o.out ? H[f.id + '|b:' + o.l.id + ':out'] : undefined
        if (o.out && oh) defs.set(o.out.name, { x: oh.x, y: oh.y, li })
      })
    })
  })
  return out
}

// ---------------- bağlantı kuralları ----------------
export const tok = (a: string, b: string): boolean => a === b || a === '*' || b === '*' || a === 'any' || b === 'any'

export function valid(from: string, to: string, nodes: GNode[]): boolean {
  const [fid, fh] = from.split('|'), [tid, th] = to.split('|')
  const fn = nodes.find((n) => String(n.id) === fid), tn = nodes.find((n) => String(n.id) === tid)
  if (!fn || !tn) return false
  if (fid === tid) return fh[0] === 'b' && th[0] === 'b' && fh.split(':')[1] !== th.split(':')[1]
  const tpar = tn.t === 'fn' ? tn.parent : undefined, fpar = fn.t === 'fn' ? fn.parent : undefined
  if (fh[0] === 'n') return tpar === fn.id
  if (tpar === fn.id) return false
  if (fpar === tn.id && (th[0] === 'i' || th === 'add')) return false
  return true
}

/** Blok satırından kendisinden önceki bir satıra kablo çekilince satırı hedefin önüne taşır. */
export function reorderForConn(nodes: GNode[], from: string, to: string): GNode[] {
  const [fa, ha] = from.split('|'), [ta, th] = to.split('|')
  if (fa !== ta || ha[0] !== 'b' || th[0] !== 'b') return nodes
  const sl = Number(ha.split(':')[1]), tl = Number(th.split(':')[1])
  return nodes.map((n) => {
    if (String(n.id) !== fa || n.t !== 'fn') return n
    const ls = n.lines.slice()
    const si = ls.findIndex((x) => x.id === sl), ti = ls.findIndex((x) => x.id === tl)
    if (si < 0 || ti < 0 || si < ti) return n
    const mv = ls.splice(si, 1)[0]; ls.splice(ti, 0, mv); return { ...n, lines: ls }
  })
}

/** "Seçileni çalıştır" kapsamı: köke bağlanan her şey (üst sınıf, çocuk fonksiyonlar, kablo kaynakları, satır başvuruları). */
export function upstream(root: number, nodes: GNode[], conns: Conn[]): Record<number, true> {
  const set: Record<number, true> = {}; const q = [root]
  while (q.length) {
    const id = q.pop() as number; if (set[id]) continue; set[id] = true
    const n = nodeById(nodes, id)
    if (n) {
      if (n.t === 'fn' && n.parent) q.push(n.parent)
      if (n.t === 'inst' && n.cls !== undefined) q.push(n.cls)
      nodes.forEach((k) => { if (k.t === 'fn' && k.parent === id) q.push(k.id) })
      if (n.t === 'fn') n.lines.forEach((l) => { if (isBlock(l) && l.ref.t === 'node') q.push(l.ref.id) })
    }
    conns.forEach((c) => { if (nodeKey(c.to) === id) q.push(nodeKey(c.from)) })
  }
  return set
}

/** Çalıştırma sonucunun hâlâ geçerli olup olmadığını anlamak için konum/boyut/renk dışı imza. */
export function sig(nodes: GNode[], conns: Conn[]): string {
  return JSON.stringify(nodes.map((n) => { const r: Record<string, unknown> = { ...n }; delete r.x; delete r.y; delete r.w; delete r.h; delete r.color; delete r.open; delete r.file; return r })) + JSON.stringify(conns)
}

export function keyName(key: string, g: G): string {
  const nodes = g.nodes
  const [id, h] = key.split('|'); const n = nodes.find((m) => String(m.id) === id); if (!n) return '?'
  if (n.t === 'inp' || n.t === 'view') return n.name
  if (n.t === 'inst') {
    const c = clsInfo(n, nodes, g.reg); if (!c) return n.name
    if (h === 's') return n.name
    if (h[0] === 'i') { const p = c.inputs.find((x) => x.id === Number(h.slice(2))); return n.name + '(' + (p ? p.name : '?') + ')' }
    if (h[0] === 'p') { const p = c.props.find((x) => x.id === Number(h.slice(2))); return n.name + '.' + (p ? p.name : '?') }
    if (h[0] === 'm') { const f = c.methods.find((x) => x.id === Number(h.slice(1))); return n.name + '.' + (f ? f.name : '?') + '()' }
    const [fi, pi] = h.slice(1).split('_').map(Number); const f = c.methods.find((x) => x.id === fi); const p = f && f.params.find((x) => x.id === pi)
    return n.name + '.' + (f ? f.name : '?') + '(' + (p ? p.name : '?') + ')'
  }
  if (h === 'r') return n.name + '()'
  const k = Number(String(h).slice(2))
  if (n.t === 'cls') {
    if (h[0] === 'p') { const p = n.props.find((x) => x.id === k); return n.name + '.' + (p ? p.name : '?') }
    if (h[0] === 'n') { const p = n.inputs.find((x) => x.id === k); return n.name + '.' + (p ? p.name : '?') + ' (iç)' }
    if (h[0] === 'i') { const p = n.inputs.find((x) => x.id === k); return n.name + '(' + (p ? p.name : '?') + ')' }
    return n.name
  }
  if (h[0] === 'a') { const p = n.params.find((x) => x.id === k); return n.name + '(' + (p ? p.name : '?') + ')' }
  if (h[0] === 'b') {
    const [, lid, pk] = h.split(':'); const i = n.lines.findIndex((x) => x.id === Number(lid)); const l = n.lines[i]
    const lab = l && isBlock(l) ? ports(l, nodes).label : (asg(l && (l as TextLine).text) || { name: '' }).name
    return n.name + ' · satır ' + (i + 1) + ' ' + (lab || '') + (pk === 'out' || pk === 'v' || pk === 'ret' ? '' : ' ' + pk)
  }
  return n.name
}

// ---------------- kablo çizimi ----------------
export function roundPath(pts: number[][], r: number): string {
  const P = pts.filter((p, i) => i === 0 || Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) > 0.5)
  let d = 'M' + P[0][0] + ' ' + P[0][1]
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1], b = P[i], c = P[i + 1]
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]); const rr = Math.min(r, l1 / 2, l2 / 2)
    d += ' L' + (b[0] - (b[0] - a[0]) / l1 * rr) + ' ' + (b[1] - (b[1] - a[1]) / l1 * rr) + ' Q' + b[0] + ' ' + b[1] + ' ' + (b[0] + (c[0] - b[0]) / l2 * rr) + ' ' + (b[1] + (c[1] - b[1]) / l2 * rr)
  }
  const L = P[P.length - 1]
  return d + ' L' + L[0] + ' ' + L[1]
}

export function wirePts(a: Hd, b: Hd): number[][] {
  const ox = a.x + 26, ix = b.x - 26
  if (ix >= ox) { const mx = (a.x + b.x) / 2; return [[a.x, a.y], [mx, a.y], [mx, b.y], [b.x, b.y]] }
  const ym = Math.abs(a.y - b.y) < 8 ? a.y + 70 : (a.y + b.y) / 2
  return [[a.x, a.y], [ox, a.y], [ox, ym], [ix, ym], [ix, b.y], [b.x, b.y]]
}

// ---------------- değer biçimleme (sunucunun V kodlaması → Python benzeri gösterim) ----------------
function pyStr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'"
  return q + s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t').split(q).join('\\' + q) + q
}

export function fmt(v: V | undefined, full = false): string {
  if (v === undefined) return ''   // sunucu bu değeri hesaplamadı (ör. çalıştırılmayan öğe)
  if (v === null) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'string') return pyStr(v)
  const lim = full ? 500 : 8
  const seq = (items: V[], total: number) => {
    const nested = full && items.some((x) => Array.isArray(x))
    return items.slice(0, lim).map((x) => fmt(x, full)).join(nested ? ',\n ' : ', ') + (total > lim ? ', …' : '')
  }
  if (Array.isArray(v)) return '[' + seq(v, v.length) + ']'
  if (v.$l) return '[' + seq(v.$l, Math.max(v.$n ?? 0, v.$l.length)) + ']'
  if (v.$t) return '(' + seq(v.$t, v.$t.length) + (v.$t.length === 1 ? ',' : '') + ')'
  if (v.$d) {
    const dl = full ? 200 : 6
    return '{' + v.$d.slice(0, dl).map(([k, x]) => fmt(k, full) + ': ' + fmt(x, full)).join(', ') + (v.$d.length > dl ? ', …' : '') + '}'
  }
  if (v.$f !== undefined) return v.$f
  if (v.$o !== undefined) return v.$o + '(' + Object.keys(v.a || {}).map((k) => k + '=' + fmt((v.a as Record<string, V>)[k], full)).join(', ') + ')'
  if (v.$x !== undefined) {
    const head = v.$x + '[' + (v.shape || []).join('×') + ' ' + (v.dtype || '') + ']'
    const total = (v.shape || []).reduce((a, b) => a * b, 1)
    return v.v && v.v.length ? head + ' [' + v.v.slice(0, 8).map((x) => fmt(x)).join(', ') + (total > 8 ? ', …' : '') + ']' : head
  }
  return v.$r !== undefined ? v.$r : String(v)
}

/** Değerin girintili (çok satırlı) yazımı: sözlük / liste / demet alt alta; kısa ve düz olanlar tek satırda kalır. Görüntüleyici kartı için. */
export function pretty(v: V | undefined, pad = ''): string {
  if (v === undefined || v === null || typeof v !== 'object') return fmt(v, true)
  const inner = pad + '  '
  const wrap = (open: string, close: string, items: string[], more: boolean): string => {
    if (!items.length) return open + close
    const flat = open + items.join(', ') + (more ? ', …' : '') + close
    if (flat.length <= 80 && !flat.includes('\n')) return flat
    return open + '\n' + items.map((x) => inner + x).join(',\n') + (more ? ',\n' + inner + '…' : '') + '\n' + pad + close
  }
  const seq = (open: string, close: string, items: V[], total: number) => wrap(open, close, items.slice(0, 500).map((x) => pretty(x, inner)), total > Math.min(items.length, 500))
  if (Array.isArray(v)) return seq('[', ']', v, v.length)
  if (v.$l) return seq('[', ']', v.$l, Math.max(v.$n ?? 0, v.$l.length))
  if (v.$t) return seq('(', ')', v.$t, v.$t.length)
  if (v.$d) return wrap('{', '}', v.$d.slice(0, 200).map(([k, x]) => fmt(k, true) + ': ' + pretty(x, inner)), v.$d.length > 200)
  return fmt(v, true)
}
/** Metin JSON ise (tek belge ya da satır başına bir belge: .jsonl) girintili hali; değilse null. Kesik kalan son satır olduğu gibi bırakılır. */
export function prettyJson(text: string): string | null {
  const t = text.trim(); if (!/^[[{]/.test(t)) return null
  const one = (x: string): string | null => { try { return JSON.stringify(JSON.parse(x), null, 2) } catch { return null } }
  const whole = one(t); if (whole !== null) return whole
  const rows = t.split(/\r?\n/).filter((x) => x.trim()); const out = rows.map(one)
  if (rows.length < 2 || out.slice(0, -1).some((x) => x === null)) return null
  return out.map((x, i) => x ?? rows[i]).join('\n')
}

/** Kablo rozeti için Python tür adı. */
export function typeName(v: V | undefined): string {
  if (v === undefined || v === null) return 'NoneType'
  if (typeof v === 'boolean') return 'bool'
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float'
  if (typeof v === 'string') return 'str'
  if (Array.isArray(v) || v.$l) return 'list'
  if (v.$t) return 'tuple'
  if (v.$d) return 'dict'
  if (v.$f !== undefined) return 'float'
  if (v.$o !== undefined) return v.$o
  if (v.$x !== undefined) return v.$x
  return 'object'
}

export const DEFAULT_FILE = 'kodsuz_tasarim.py'   // dosyası seçilmemiş kartların yazıldığı dosya (sunucudaki DEFAULT_FILE ile aynı)
/** Kartın yazılacağı dosya; metot ve `__init__` sınıfının dosyasına gider. */
export function fileOf(n: GNode, nodes: GNode[]): string {
  const p = n.t === 'fn' && n.parent ? nodeById(nodes, n.parent) : undefined
  const o = p ?? n
  return (o.t === 'cls' && o.src?.file) || o.file || DEFAULT_FILE   // tuvalde açılmış hazır sınıf kendi kaynak dosyasındadır
}
