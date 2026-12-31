// Kodsuz kodlama arayüzü — tür tanımları (bkz. docs/KODSUZ_SOZLESME.md)

export type Kind = 'text' | 'int' | 'float' | 'list'

export interface Param { id: number; name: string; type: string; def?: string }

/** `file`: kartın yazılacağı dosya (proje köküne göre .py yolu); yoksa varsayılan dosya. Metot, sınıfının dosyasına gider. */
interface BaseNode { id: number; x: number; y: number; w?: number; h?: number; name: string; color?: string; file?: string }

export interface InpNode extends BaseNode { t: 'inp'; kind: Kind; value: string }
export interface ClsNode extends BaseNode { t: 'cls'; inputs: Param[]; props: Param[] }

export type LineRef = { t: 'op'; op: 'mul' | 'add' | 'matmul' } | { t: 'node'; id: number }
export interface TextLine { id: number; text: string; ind?: number; k?: undefined }
export interface BlockLine { id: number; k: 'b'; ref: LineRef; v: string; open?: boolean; ind?: number }
export type Line = TextLine | BlockLine

export interface FnNode extends BaseNode {
  t: 'fn'; parent?: number | null; init?: boolean; type: string; params: Param[]; lines: Line[]
}
/** `cls` (grafikteki sınıf) ya da `reg` (sunucu kaydındaki hazır sınıf adı); ikisinden biri. */
export interface InstNode extends BaseNode { t: 'inst'; cls?: number; reg?: string }

export type GNode = InpNode | ClsNode | FnNode | InstNode
export interface Conn { id: number; from: string; to: string }

// ---- hazır sınıf kaydı ----
export interface RegMethod { id: number; name: string; type: string; params: Param[] }
export interface RegClass {
  name: string; module: string; doc: string; inputs: Param[]; props: Param[]; methods: RegMethod[]
}

/** Seçili proje: `root` klasörü, yalnız `dirs` (köke göre) taranır. */
export interface Proj { root: string; dirs: string[] }
/** Dosya ağacı klasörü; `own`: dosyayı tuval üretmiş (elle yazılmış dosyada tuvalin kodu sondaki blokta durur). */
export interface TreeDir { dir: string; files: { name: string; own: boolean }[] }
/** Kütüphane kataloğu öğesi: `params` zorunlu parametre adları (kartın girişleri), `sig` tam imza. */
export interface LibItem { name: string; kind: 'fn' | 'cls'; params: string[]; sig: string; doc: string }
export interface Design { nodes: GNode[]; conns: Conn[]; nid: number; view: ViewT; dirs?: string[] }

// ---- değer kodlaması V ----
export interface VObj {
  $t?: V[]; $d?: [V, V][]; $f?: string; $o?: string; a?: Record<string, V>
  $x?: string; shape?: number[]; dtype?: string; v?: V[]; $r?: string; $l?: V[]; $n?: number
}
export type V = null | boolean | number | string | V[] | VObj

export type LineRes =
  | { k: 'a'; name: string; val: V } | { k: 'r'; val: V } | { k: 'x'; val: V }
  | { k: 'c'; val: boolean } | { k: 'l'; n: number } | { k: 'e'; msg: string }
export interface FnRec { err: { line: number; msg: string } | null; args: V[]; ret: V; lines: Record<string, LineRes> }
export interface RunErr { node: number; title: string; msg: string }
export interface RunOk {
  ok: true; ms: number; code: string
  values: Record<string, V>; fns: Record<string, FnRec>; objs: Record<string, V>; errs: RunErr[]; stdout?: string
}
export interface Fail { ok: false; msg: string }
export interface CodeView { code: string; map: Record<string, [number, number][]> }
/** `files`: proje seçiliyken her dosyanın yazılacak tam metni ve kendi satır haritası. */
export interface CodeRes { code: string; map?: Record<string, [number, number][]>; files?: Record<string, CodeView> }   // map: düğüm kimliği -> kod satır aralıkları (1 tabanlı)
export type LineResp = { ok: true; val: V } | Fail

// ---- yerleşim ----
export interface Rect { x: number; y: number; w: number; h: number; ao?: { x: number; y: number; w: number; h: number } }
export interface Hd { x: number; y: number; type: string; dir: 'in' | 'out'; node: number }

export interface PortItem { key: string; name: string; type: string; dir: 'in' | 'out' }
export interface Ports { label: string; icon: string; prim: { key: string; type: string } | null; list: PortItem[]; preview: string[] }
export interface Asg { name: string; type: string }
export type LineBox =
  | { t: true; l: TextLine; y: number; h: number; out: Asg | null }
  | { t: false; l: BlockLine; y: number; h: number; vis: PortItem[]; prim: Ports['prim']; label: string; icon: string; pre: string[] }

/** Örnek düğümünün gösterdiği sınıf imzası (grafikteki sınıf ya da hazır sınıf). */
export interface ClsInfo {
  name: string; reg: boolean; inputs: Param[]; props: Param[]
  file?: string   // hazır sınıfın kaynak dosyası (proje köküne göre)
  methods: { id: number; name: string; type: string; params: Param[] }[]
}

export interface ViewT { k: number; x: number; y: number }
export interface Snap { nodes: GNode[]; conns: Conn[] }
export interface Ran { root: 'all' | number; scope: Record<number, true> | null; sig: string; resp: RunOk }
export interface LineRunState { key: string; loading: boolean; ok?: boolean; val?: V; msg?: string }
