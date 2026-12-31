// Sunucu uçları (docs/KODSUZ_SOZLESME.md §2). `?mock=1` ile sahte yanıtlar.
import { mockCodeRes, mockLine, mockRegistry, mockRun } from './mock.ts'
import type { CodeRes, Conn, Design, Fail, GNode, LineResp, Proj, RegClass, RunOk, TreeDir } from './types.ts'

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

export async function fetchRun(nodes: GNode[], conns: Conn[], proj: Proj | null, scope: number[] | null, root?: number): Promise<RunOk | Fail> {
  if (MOCK) return mockRun(nodes, conns, scope)
  try { return await post<RunOk | Fail>('/run', { nodes, conns, proj, scope, ...(root !== undefined ? { root } : {}) }) } catch (e) { return { ok: false, msg: String(e) } }
}

export async function fetchLine(nodes: GNode[], conns: Conn[], proj: Proj | null, fn: number, line: number): Promise<LineResp> {
  if (MOCK) return mockLine()
  try { return await post<LineResp>('/line', { nodes, conns, proj, fn, line }) } catch (e) { return { ok: false, msg: String(e) } }
}

/** Hazır sınıf kaydı; ulaşılamazsa boş (menü gizlenir). */
export async function fetchRegistry(proj: Proj | null): Promise<RegClass[]> {
  if (MOCK) return mockRegistry
  try {
    const r = await fetch(BASE + '/registry' + (proj ? '?root=' + encodeURIComponent(proj.root) + '&dirs=' + encodeURIComponent(JSON.stringify(proj.dirs)) : ''))
    if (!r.ok) return []
    return ((await r.json()) as { classes?: RegClass[] }).classes ?? []
  } catch { return [] }
}

/** Proje kökünde .py içeren klasörler; klasör yoksa/ulaşılamazsa hata metni. */
export async function fetchTree(root: string): Promise<{ ok: true; dirs: TreeDir[] } | Fail> {
  try {
    const r = await fetch(BASE + '/tree?root=' + encodeURIComponent(root))
    if (!r.ok) return { ok: false, msg: 'HTTP ' + r.status }
    return (await r.json()) as { ok: true; dirs: TreeDir[] } | Fail
  } catch (e) { return { ok: false, msg: String(e) } }
}

/** Projeye kaydedilmiş tuval (yoksa null). */
export async function fetchDesign(root: string): Promise<Design | null> {
  try {
    const r = await fetch(BASE + '/design?root=' + encodeURIComponent(root))
    return r.ok ? ((await r.json()) as { design: Design | null }).design : null
  } catch { return null }
}

/** Tuvali projeye yaz (kodsuz_tasarim.json + .py). */
export async function saveDesign(proj: Proj, d: Design): Promise<Fail | { ok: true }> {
  try {
    const r = await fetch(BASE + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...d, proj }) })
    return (await r.json()) as Fail | { ok: true }
  } catch (e) { return { ok: false, msg: String(e) } }
}
