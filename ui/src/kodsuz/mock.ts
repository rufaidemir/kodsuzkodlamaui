// Geliştirme için sahte sunucu yanıtları (yalnız `?mock=1` ile devrede). Sözleşmeye uygun biçim.
// Sonuçlar artifact'teki `scenarioSiparis` için elle yazılmıştır (düğüm kimlikleri senaryoya bağlıdır).
import type { CodeRes, Conn, GNode, LineResp, RegClass, RunOk, V } from './types.ts'

const F = (s: string): V => ({ $f: s })
const OBJ = (cls: string, a: Record<string, V>): V => ({ $o: cls, a })

export const mockRegistry: RegClass[] = [{
  name: 'DVocab', module: 'dimag.vocab', doc: 'Sözlük (token ↔ kimlik).',
  inputs: [{ id: 1, name: 'tokens', type: 'list' }, { id: 2, name: 'unk', type: 'text', def: '<unk>' }],
  props: [{ id: 1, name: 'size', type: 'int' }, { id: 2, name: 'tokens', type: 'list' }],
  methods: [
    { id: 1, name: 'encode', type: 'list', params: [{ id: 1, name: 'text', type: 'text' }] },
    { id: 2, name: 'decode', type: 'text', params: [{ id: 1, name: 'ids', type: 'list' }] },
  ],
}, {
  name: 'Tensor', module: 'dimag.tensor', doc: 'Sayısal dizi.',
  inputs: [{ id: 1, name: 'data', type: 'list' }], props: [{ id: 1, name: 'shape', type: 'list' }], methods: [],
}]

const SIPARIS: Record<string, V> = {
  '101|o': 'Kalem', '102|o': F('12.5'), '103|o': 3, '107|o': 'Defter', '108|o': F('8.0'), '109|o': 2, '104|o': F('15.0'), '105|o': 'Ayşe', '106|o': 1042,
  '20|i:11': 'Kalem', '20|i:12': F('12.5'), '20|i:13': 3, '20|p:14': 'Kalem', '20|p:15': F('12.5'), '20|p:16': 3, '20|p:17': F('13.5'),
  '20|m2': F('37.5'), '20|m3': 'KALEM x3',
  '20|s': OBJ('Urun', { ad: 'Kalem', fiyat: F('12.5'), adet: 3, vergili: F('13.5') }),
  '21|i:11': 'Defter', '21|i:12': F('8.0'), '21|i:13': 2, '21|p:14': 'Defter', '21|p:15': F('8.0'), '21|p:16': 2, '21|p:17': F('9.6'),
  '21|m2': F('16.0'), '21|m3': 'DEFTER x2',
  '21|s': OBJ('Urun', { ad: 'Defter', fiyat: F('8.0'), adet: 2, vergili: F('9.6') }),
  '4|i:41': 'Ayşe', '4|i:42': F('0.1'), '4|p:43': 'Ayşe', '4|p:44': F('0.1'),
  '5|a:51': F('37.5'), '5|a:52': F('16.0'), '5|a:53': F('15.0'), '5|r': F('61.65'), '5|b:50:out': F('68.5'),
  '6|a:61': F('61.65'), '6|r': 'Ayşe: 61.65 TL',
  '7|i:71': 1042, '7|i:72': F('0.2'), '7|p:73': 1042, '7|p:74': F('0.2'),
  '8|a:81': F('61.65'), '8|r': F('73.98'), '9|r': 'FATURA #1042',
}

export function mockRun(nodes: GNode[], conns: Conn[], scope: number[] | null): RunOk {
  const inScope = (id: number) => !scope || scope.includes(id)
  const values: Record<string, V> = {}
  nodes.forEach((n) => { if (n.t === 'inp' && inScope(n.id)) values[n.id + '|o'] = n.kind === 'text' ? n.value : n.kind === 'list' ? n.value.split(',').map((t) => Number(t.trim()) || 0) : n.kind === 'int' ? parseInt(n.value, 10) || 0 : F(String(parseFloat(n.value) || 0)) })
  Object.keys(SIPARIS).forEach((k) => { const id = Number(k.split('|')[0]); if (inScope(id) && nodes.some((n) => n.id === id)) values[k] = SIPARIS[k] })
  const fns: RunOk['fns'] = {}
  const rec = (id: number, args: V[], ret: V, lines: RunOk['fns'][string]['lines']) => { if (inScope(id) && nodes.some((n) => n.id === id)) fns[id] = { err: null, args, ret, lines } }
  rec(5, [F('37.5'), F('16.0'), F('15.0')], F('61.65'), { 50: { k: 'a', name: 'ara', val: F('68.5') }, 51: { k: 'r', val: F('61.65') } })
  rec(6, [F('61.65')], 'Ayşe: 61.65 TL', { 60: { k: 'r', val: 'Ayşe: 61.65 TL' } })
  rec(8, [F('61.65')], F('73.98'), { 80: { k: 'r', val: F('73.98') } })
  rec(9, [], 'FATURA #1042', { 90: { k: 'r', val: 'FATURA #1042' } })
  rec(2, [], F('37.5'), { 20: { k: 'r', val: F('37.5') } })
  rec(3, [], 'KALEM x3', { 30: { k: 'r', val: 'KALEM x3' } })
  const objs: Record<string, V> = {}
  ;['20', '21'].forEach((k) => { if (values[k + '|s'] !== undefined) objs[k] = values[k + '|s'] })
  if (values['4|p:43'] !== undefined) objs['4'] = OBJ('Sepet', { sahip: 'Ayşe', indirim: F('0.1') })
  if (values['7|p:73'] !== undefined) objs['7'] = OBJ('Fatura', { no: 1042, kdv: F('0.2') })
  void conns
  return { ok: true, ms: 3, code: mockCode(nodes), values, fns, objs, errs: [] }
}

export function mockCode(nodes: GNode[]): string {
  const L: string[] = ['# (sahte kod — ?mock=1)']
  nodes.forEach((n) => { if (n.t === 'inp') L.push(n.name.replace(/\s+/g, '_') + ' = ' + JSON.stringify(n.kind === 'text' ? n.value : n.value)) })
  nodes.forEach((n) => { if (n.t === 'cls') L.push('class ' + n.name.replace(/\s+/g, '_') + ':\n    ...') })
  return L.join('\n')
}

export const mockCodeRes = (nodes: GNode[]): CodeRes => ({ code: mockCode(nodes) })
export const mockLine = (): LineResp => ({ ok: true, val: null })
