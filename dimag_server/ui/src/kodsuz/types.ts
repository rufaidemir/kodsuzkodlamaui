// Kodsuz kodlama arayüzü — tür tanımları (bkz. docs/KODSUZ_SOZLESME.md)

export type Kind = 'text' | 'int' | 'float' | 'list'

/** `ann` / `rdef`: dosyadan gelen parametrenin ek açıklaması ve varsayılanının kaynak yazımı (tür / varsayılan değişmedikçe aynen yazılır). */
export interface Param { id: number; name: string; type: string; def?: string; ann?: string; rdef?: string }

/** `file`: kartın yazılacağı dosya (proje köküne göre .py yolu); yoksa varsayılan dosya. Metot, sınıfının dosyasına gider. */
interface BaseNode { id: number; x: number; y: number; w?: number; h?: number; name: string; color?: string; file?: string }

export interface InpNode extends BaseNode { t: 'inp'; kind: Kind; value: string }
/** `src`: sınıfın tanımı kaynak dosyada durur (hazır sınıf tuvalde açılmış); kod onu içe aktarır, değişen metotlar o dosyaya yazılır.
 * `known`: dosyada görülen metot adları (dosyaya sonradan eklenen metot, tuvalde silinenden böyle ayrılır). */
export interface ClsNode extends BaseNode { t: 'cls'; inputs: Param[]; props: Param[]; src?: { name: string; module: string; file: string; known?: string[] } }

export type LineRef = { t: 'op'; op: 'mul' | 'add' | 'matmul' } | { t: 'node'; id: number }
export interface TextLine { id: number; text: string; ind?: number; k?: undefined }
export interface BlockLine { id: number; k: 'b'; ref: LineRef; v: string; open?: boolean; ind?: number }
export type Line = TextLine | BlockLine

export interface FnNode extends BaseNode {
  t: 'fn'; parent?: number | null; init?: boolean; type: string; params: Param[]; lines: Line[]
  // dosyadan gelen metot (bkz. server/kodsuz_src.py): kaynak adı + içe aktarıldığı andaki özeti, dekoratörler, ilk bağımsız değişken (self/cls/''),
  // dönüş ek açıklamasının kaynak yazımı; `lock`: tuvalde birebir temsil edilemiyor, dosyaya yazılmaz
  src?: { name: string; h: string }; deco?: string[]; first?: string; rann?: string; lock?: boolean
  fold?: boolean   // kod satırları gizli (kart kısa görünür)
}
/** `cls` (grafikteki sınıf) ya da `reg` (sunucu kaydındaki hazır sınıf adı); ikisinden biri. */
/** `open`: hazır sınıf kartı kaynak koduyla (ayrıntılı) gösterilir; yoksa özet. `src`: ayrıntılı görünümde kodu açık parçalar (bkz. engine.partKey). */
export interface InstNode extends BaseNode { t: 'inst'; cls?: number; reg?: string; open?: boolean; src?: string[] }

/** Görüntüleyici: girişine (`v`) bağlanan çıktının çalıştırmadaki değerini gösterir; koda bir şey eklemez. */
export interface ViewNode extends BaseNode { t: 'view' }

export type GNode = InpNode | ClsNode | FnNode | InstNode | ViewNode
export interface Conn { id: number; from: string; to: string }

// ---- hazır sınıf kaydı ----
export interface RegMethod { id: number; name: string; type: string; params: Param[] }
/** Hazır sınıfın kaynak parçası: 'head' = class satırından ilk metoda kadar, 'def' = bir metot. `code` girintisiz kaynak, `line` dosyadaki ilk satırı;
 * `ro`: arayüzden düzenlenemez. */
export interface RegPart {
  kind: 'head' | 'def'; name: string; line: number; code: string; ro?: boolean
  sig?: string   // metodun tek satırlık imzası: `(self, x: int = 1) -> str`
  reads?: string[]; writes?: string[]; uses?: string[]   // metodun okuduğu / yazdığı özellikler ve kullandığı diğer metotlar (self.x)
}
/** Hazır sınıfın tuval biçimi (sunucudan): sınıf ve metot düğümlerinin kimliksiz, konumsuz alanları. */
export interface ClassNodes {
  cls: Pick<ClsNode, 'name' | 'inputs' | 'props' | 'src'>
  fns: Pick<FnNode, 'name' | 'type' | 'params' | 'lines' | 'init' | 'src' | 'deco' | 'first' | 'rann' | 'lock'>[]
}
/** Tuvalde açılmış hazır sınıfın kaynak dosyasına göre farkı (bkz. server/kodsuz_src.sync_src); `id` sınıf kartı. */
export interface SrcSync {
  id: number
  set: { id: number; fn: ClassNodes['fns'][number]; inputs?: Param[] }[]; add: { fn: ClassNodes['fns'][number]; inputs?: Param[] }[]; del: number[]
  src: { id: number; src: { name: string; h: string } }[]; props?: Param[]; known?: string[]
}
/** Hazır sınıfın kaynak dosyasında yerinde düzenleme (bkz. server/kodsuz_src.py). */
export type ClassOp =
  | { kind: 'part'; index: number; old: string; code: string }
  | { kind: 'rename'; scope: 'param' | 'attr'; method?: string; old: string; new: string }
export interface RegClass {
  name: string; module: string; doc: string; inputs: Param[]; props: Param[]; methods: RegMethod[]; parts?: RegPart[]
}

/** Seçili proje: `root` klasörü, yalnız `dirs` (köke göre) taranır. */
export interface Proj { root: string; dirs: string[] }
/** Dosya ağacı klasörü; `own`: dosyayı tuval üretmiş (elle yazılmış dosyada tuvalin kodu sondaki blokta durur). */
/** Projenin veri klasöründeki dosya (`path` proje köküne göre). */
export interface DataFile { path: string; size: number }
export interface DataPreview extends DataFile { text: string; cut: boolean; binary: boolean }
/** Proje içindeki dosyanın görüntüleyici önizlemesi: resim (`image`; kendisi ayrı istenir) ya da metnin başı. */
export type FilePreview = DataFile & { mtime: number } & ({ image: true } | { image: false; text: string; cut: boolean; binary: boolean })
export interface TreeDir { dir: string; files: { name: string; own: boolean }[] }
/** Kütüphane kataloğu öğesi: `params` zorunlu parametre adları (kartın girişleri), `sig` tam imza. */
export interface LibItem { name: string; kind: 'fn' | 'cls'; params: string[]; sig: string; doc: string }
/** `ts`: kayıt zamanı (ms); tarayıcıdaki kopya ile sunucudakinden yenisi açılır. */
export interface Design { nodes: GNode[]; conns: Conn[]; nid: number; view: ViewT; dirs?: string[]; ts?: number; groups?: Group[] }
/** Kart grubu: üyeleri (`ids`: üst düzey kartlar) saran başlıklı, renkli çerçeve; yalnız görseldir. */
export interface Group { id: number; name: string; desc: string; color: string; ids: number[] }

/** Koddaki modül düzeyi fonksiyon (hazır): `params` varsayılansız parametreler. */
export interface RegFn { name: string; module: string; doc: string; params: string[]; sig: string }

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
  /** Kalıcı oturum: bu istekte çalışan düğümler, bellekte yaşayan nesne sayısı, oturum yeniden başladıysa nedeni. */
  session?: { ran: number[]; live: number; restarted: string | null }
}
export interface Fail { ok: false; msg: string }
/** `src`: elle yazılmış kaynak dosya (tuvalde açılmış hazır sınıfın dosyası); tuval yalnız değişen metotlarını yazar. */
export interface CodeView { code: string; map: Record<string, [number, number][]>; src?: boolean }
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
  parts?: RegPart[]   // hazır sınıfın kaynak parçaları
  methods: { id: number; name: string; type: string; params: Param[] }[]
}

export interface ViewT { k: number; x: number; y: number }
export interface Snap { nodes: GNode[]; conns: Conn[] }
export interface Ran { root: 'all' | number; scope: Record<number, true> | null; sig: string; resp: RunOk }
export interface LineRunState { key: string; loading: boolean; ok?: boolean; val?: V; msg?: string }
