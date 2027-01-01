// Sunucu uçları (docs/KODSUZ_SOZLESME.md §2). `?mock=1` ile sahte yanıtlar.
import { mockCodeRes, mockLine, mockRegistry, mockRun } from './mock.ts'
import type { ClassNodes, ClassOp, CodeRes, Conn, DataFile, DataPreview, Design, Fail, GNode, LibItem, LineResp, Proj, RegClass, RegFn, RunOk, SrcSync, TreeDir, FilePreview } from './types.ts'

export const MOCK = new URLSearchParams(location.search).get('mock') === '1'
const BASE = '/api/kodsuz'

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(path + ': HTTP ' + r.status)
  return (await r.json()) as T
}

export async function fetchCode(nodes: GNode[], conns: Conn[], proj: Proj | null): Promise<CodeRes> {
  return MOCK ? mockCodeRes(nodes) : post<CodeRes>('/code', { nodes, conns, proj })
}

/** Kalıcı oturumda çalıştırır (nesneler istekler arasında yaşar). `root` yoksa tüm tuval, oturum baştan; `call`: örnek kartında yalnız bu metot. */
export async function fetchRun(nodes: GNode[], conns: Conn[], proj: Proj | null, scope: number[] | null, root?: number, call?: number): Promise<RunOk | Fail> {
  if (MOCK) return mockRun(nodes, conns, scope)
  try {
    return await post<RunOk | Fail>('/run', { nodes, conns, proj, scope, session: true, ...(root !== undefined ? { root } : {}), ...(call !== undefined ? { call } : {}) })
  } catch (e) { return { ok: false, msg: String(e) } }
}
/** Projenin oturumunu kapat (bellekteki nesneler gider). */
export async function resetKernel(root: string | null): Promise<void> {
  if (MOCK) return
  try { await post<{ ok: boolean }>('/kernel/reset', { root }) } catch { /* sunucu yok: yapacak bir şey yok */ }
}

export async function fetchLine(nodes: GNode[], conns: Conn[], proj: Proj | null, fn: number, line: number): Promise<LineResp> {
  if (MOCK) return mockLine()
  try { return await post<LineResp>('/line', { nodes, conns, proj, fn, line }) } catch (e) { return { ok: false, msg: String(e) } }
}

/** Koddaki hazır sınıflar ve fonksiyonlar; ulaşılamazsa boş. */
export async function fetchRegistry(proj: Proj | null): Promise<{ classes: RegClass[]; functions: RegFn[] }> {
  if (MOCK) return { classes: mockRegistry, functions: [] }
  try {
    const r = await fetch(BASE + '/registry' + (proj ? '?root=' + encodeURIComponent(proj.root) + '&dirs=' + encodeURIComponent(JSON.stringify(proj.dirs)) : ''))
    if (!r.ok) return { classes: [], functions: [] }
    const j = (await r.json()) as { classes?: RegClass[]; functions?: RegFn[] }
    return { classes: j.classes ?? [], functions: j.functions ?? [] }
  } catch { return { classes: [], functions: [] } }
}

/** Hazır sınıfın tuval biçimi (sınıf kartı + metot kartları); bulunamazsa null. */
export async function fetchClassNodes(proj: Proj | null, name: string): Promise<ClassNodes | null> {
  if (MOCK) return null
  try {
    const r = await fetch(BASE + '/class/nodes?name=' + encodeURIComponent(name) + (proj ? '&root=' + encodeURIComponent(proj.root) + '&dirs=' + encodeURIComponent(JSON.stringify(proj.dirs)) : ''))
    const j = r.ok ? ((await r.json()) as ClassNodes & { ok: boolean }) : null
    return j && j.ok ? j : null
  } catch { return null }
}

/** Hazır sınıfın kaynak dosyasını yerinde düzenle; `name` sınıfın (değişmiş olabilecek) adıdır. */
export async function classEdit(proj: Proj | null, name: string, op: ClassOp): Promise<Fail | { ok: true; name: string; file: string }> {
  try { return await post<Fail | { ok: true; name: string; file: string }>('/class/edit', { name, op, proj }) } catch (e) { return { ok: false, msg: String(e) } }
}

/** Hazır sınıfın kaynak kodu (dosyası ve ilk satır numarasıyla); bulunamazsa null. */
export async function fetchSource(proj: Proj | null, name: string): Promise<{ file: string; line: number; code: string } | null> {
  if (MOCK) return null
  try {
    const r = await fetch(BASE + '/source?name=' + encodeURIComponent(name) + (proj ? '&root=' + encodeURIComponent(proj.root) + '&dirs=' + encodeURIComponent(JSON.stringify(proj.dirs)) : ''))
    const j = r.ok ? ((await r.json()) as { ok: boolean; file: string; line: number; code: string }) : null
    return j && j.ok ? j : null
  } catch { return null }
}

/** Proje kökünde .py içeren klasörler; klasör yoksa/ulaşılamazsa hata metni. */
export async function fetchTree(root: string): Promise<{ ok: true; dirs: TreeDir[]; default_dirs: string[] } | Fail> {
  try {
    const r = await fetch(BASE + '/tree?root=' + encodeURIComponent(root))
    if (!r.ok) return { ok: false, msg: 'HTTP ' + r.status }
    return (await r.json()) as { ok: true; dirs: TreeDir[]; default_dirs: string[] } | Fail
  } catch (e) { return { ok: false, msg: String(e) } }
}

/** Projenin veri klasöründeki dosyalar (`dir`: klasörün köke göre adı); ulaşılamazsa boş. */
export async function fetchData(root: string): Promise<{ dir: string; files: DataFile[] }> {
  const r = await getJson<{ ok: true; dir: string; files: DataFile[] }>('/data?root=' + encodeURIComponent(root))
  return r.ok ? r : { dir: '', files: [] }
}
/** Veri dosyasının başı (büyük dosyada yalnız ilk kısmı: `cut`). */
export const fetchDataPreview = (root: string, path: string) =>
  getJson<DataPreview & { ok: true }>('/data/preview?root=' + encodeURIComponent(root) + '&path=' + encodeURIComponent(path))

/** Proje içindeki dosyanın önizlemesi (yol köke göre ya da mutlak); dosya yoksa / proje dışındaysa `ok: false`. */
export const fetchFilePreview = (root: string, path: string) =>
  getJson<FilePreview & { ok: true }>('/file/preview?root=' + encodeURIComponent(root) + '&path=' + encodeURIComponent(path))
/** Proje içindeki resim dosyasının adresi; `mtime` dosya değişince tarayıcının yeniden yüklemesi için. */
export const fileRawUrl = (root: string, path: string, mtime: number) =>
  BASE + '/file/raw?root=' + encodeURIComponent(root) + '&path=' + encodeURIComponent(path) + '&t=' + mtime

/** Kaydedilmiş tuval (yoksa null): projede proje klasöründen, projesizken (`root` null) sunucunun kullanıcı klasöründen. */
export async function fetchDesign(root: string | null): Promise<Design | null> {
  try {
    const r = await fetch(BASE + '/design' + (root ? '?root=' + encodeURIComponent(root) : ''))
    return r.ok ? ((await r.json()) as { design: Design | null }).design : null
  } catch { return null }
}

/** Tuvali kaydet (projede kod dosyalarıyla birlikte). `keepalive`: sayfa kapanırken de gönderilsin (tarayıcı sınırı ~64 KB). */
export async function saveDesign(proj: Proj | null, d: Design, keepalive = false): Promise<Fail | { ok: true; files: Record<string, string>; warnings: string[]; sync?: SrcSync[] }> {
  try {
    const body = JSON.stringify({ ...d, proj })
    const r = await fetch(BASE + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: keepalive && body.length < 60000 })
    return (await r.json()) as Fail | { ok: true; files: Record<string, string>; warnings: string[]; sync?: SrcSync[] }
  } catch (e) { return { ok: false, msg: String(e) } }
}

/** Son açılan proje (sunucuda saklanır; tarayıcı deposu boşsa buradan geri gelir). */
export async function fetchSession(): Promise<{ root: string | null; dirs?: string[] }> {
  try { const r = await fetch(BASE + '/session'); return r.ok ? ((await r.json()) as { root: string | null; dirs?: string[] }) : { root: null } } catch { return { root: null } }
}
export async function saveSession(root: string | null): Promise<void> {
  try { await fetch(BASE + '/session', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root }) }) } catch { /* sunucu yok */ }
}

async function getJson<T>(path: string): Promise<T | Fail> {
  try { const r = await fetch(BASE + path); return r.ok ? ((await r.json()) as T) : { ok: false, msg: 'HTTP ' + r.status } } catch (e) { return { ok: false, msg: String(e) } }
}
/** Kodun çalışacağı Python ortamında kurulu kütüphane adları. */
export const fetchLibs = (root: string | null) => getJson<{ ok: true; libs: string[]; python: string; own_python: boolean }>('/libs' + (root ? '?root=' + encodeURIComponent(root) : ''))
/** Bir modülün (numpy, torch.nn…) fonksiyon ve sınıfları. */
export const fetchLib = (root: string | null, module: string) => getJson<{ ok: true; items: LibItem[] }>('/lib?module=' + encodeURIComponent(module) + (root ? '&root=' + encodeURIComponent(root) : ''))

/** Ağaç işlemleri: yeni dosya/klasör (`''`), tuval dosyasını yeniden adlandırma (`/rename`), boş dosya/klasörü silme (`/delete`). */
export async function fsOp(op: '' | '/rename' | '/delete', body: { root: string; path: string; kind?: 'file' | 'dir'; to?: string }): Promise<Fail | { ok: true; path?: string }> {
  try { return await post<Fail | { ok: true; path?: string }>('/fs' + op, body) } catch (e) { return { ok: false, msg: String(e) } }
}
