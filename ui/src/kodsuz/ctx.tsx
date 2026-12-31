// Bileşenlerin paylaştığı türetilmiş görünüm: yerleşim + çalıştırma sonucu erişimi.
import { createContext, useContext } from 'react'
import { sig } from './engine.ts'
import type { G } from './engine.ts'
import type { Store, State } from './store.ts'
import type { FnRec, Hd, Rect, RunOk, V } from './types.ts'

export interface RunView {
  active: boolean            // en az bir çalıştırma var
  stale: boolean             // çalıştırmadan sonra grafik değişti
  resp: RunOk | null
  vis: (id: number) => boolean
  has: (key: string) => boolean
  val: (key: string) => V | undefined    // görünür değilse/yoksa undefined
  fn: (id: number) => FnRec
}
export interface K { s: State; st: Store; g: G; H: Record<string, Hd>; R: Record<number, Rect>; run: RunView }

const EMPTY: FnRec = { err: null, args: [], ret: null, lines: {} }

export function makeRun(s: State): RunView {
  const ran = s.ran
  const vis = (id: number) => !!ran && (!ran.scope || !!ran.scope[id]) && s.nodes.some((n) => n.id === id)
  // iç çıkış (`n:`) değeri sınıfın o girdisine gelen etkin değerdir
  const norm = (key: string) => key.replace(/\|n:/, '|i:')
  const nid = (key: string) => Number(key.split('|')[0])
  const has = (key: string) => !!ran && vis(nid(key)) && norm(key) in ran.resp.values
  return {
    active: !!ran, stale: !!ran && ran.sig !== sig(s.nodes, s.conns), resp: ran ? ran.resp : null, vis, has,
    val: (key) => (ran && vis(nid(key)) ? ran.resp.values[norm(key)] : undefined),
    fn: (id) => (ran && vis(id) ? ran.resp.fns[id] ?? EMPTY : EMPTY),
  }
}

export const Ctx = createContext<K>(null as unknown as K)
export const useK = (): K => useContext(Ctx)
