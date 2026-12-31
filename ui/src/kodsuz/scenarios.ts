// Başlangıç tuvali ve `?scenario=siparis` test senaryosu (artifact'teki defaults() / scenarioSiparis()).
import type { Conn, FnNode, GNode, InpNode, Line, Param } from './types.ts'

export interface Graph { nid: number; sel: number | null; nodes: GNode[]; conns: Conn[] }

export function defaults(): Graph {
  return {
    nid: 100, sel: 1,
    nodes: [
      { id: 1, t: 'cls', x: 290, y: 40, name: 'Kisi',
        inputs: [{ id: 2, name: 'ad', type: 'text' }, { id: 3, name: 'yas', type: 'int' }],
        props: [{ id: 4, name: 'ad', type: 'text' }, { id: 5, name: 'yas', type: 'int' }] },
      { id: 6, t: 'fn', parent: 1, x: 8, y: 8, w: 270, name: 'selamla', type: 'text',
        params: [{ id: 7, name: 'mesaj', type: 'text' }],
        lines: [{ id: 8, text: 'selam = "Merhaba " + mesaj' }, { id: 9, text: 'return selam' }] },
      { id: 10, t: 'inp', kind: 'text', x: 30, y: 70, name: 'isim', value: 'Ali' },
      { id: 11, t: 'inp', kind: 'int', x: 30, y: 230, name: 'yas_degeri', value: '30' },
      { id: 12, t: 'inp', kind: 'list', x: 30, y: 390, name: 'notlar', value: '1, 2, 3' },
    ],
    conns: [{ id: 20, from: '10|o', to: '1|i:2' }, { id: 21, from: '11|o', to: '1|i:3' }, { id: 22, from: '1|n:2', to: '6|a:7' }],
  }
}

export function scenarioSiparis(): Graph {
  const P = (id: number, name: string, type: string, def?: string): Param => ({ id, name, type, ...(def !== undefined ? { def } : {}) })
  const F = (id: number, parent: number, y: number, name: string, type: string, params: Param[], lines: string[]): FnNode => ({
    id, t: 'fn', parent, x: 8, y, w: 270, name, type, params, lines: lines.map((text, i): Line => ({ id: id * 10 + i, text })),
  })
  const I = (id: number, kind: InpNode['kind'], y: number, name: string, value: string): InpNode => ({ id, t: 'inp', kind, x: 20, y, name, value })
  return {
    nid: 1000, sel: null,
    nodes: [
      { id: 1, t: 'cls', x: 250, y: 40, w: 650, name: 'Urun', inputs: [P(11, 'ad', 'text'), P(12, 'fiyat', 'float'), P(13, 'adet', 'int', '1')], props: [P(14, 'ad', 'text'), P(15, 'fiyat', 'float'), P(16, 'adet', 'int'), P(17, 'vergili', 'float')] },
      { id: 10, t: 'fn', init: true, parent: 1, x: 8, y: 8, w: 270, name: '__init__', type: 'text', params: [], lines: [{ id: 100, text: 'self.vergili = self.fiyat * 1.2' }, { id: 101, text: 'if self.adet > 2:' }, { id: 102, text: 'self.vergili = self.vergili * 0.9', ind: 1 }] },
      F(2, 1, 190, 'tutar', 'float', [], ['return self.fiyat * self.adet']),
      F(3, 1, 440, 'etiket', 'text', [], ['return f"{self.ad.upper()} x{self.adet}"']),
      { id: 4, t: 'cls', x: 960, y: 40, w: 650, name: 'Sepet', inputs: [P(41, 'sahip', 'text'), P(42, 'indirim', 'float', '0.1')], props: [P(43, 'sahip', 'text'), P(44, 'indirim', 'float')] },
      F(5, 4, 8, 'toplam', 'float', [P(51, 'a', 'float'), P(52, 'b', 'float'), P(53, 'c', 'float')], ['ara = a + b + c', 'return ara - ara * self.indirim']),
      F(6, 4, 360, 'ozet', 'text', [P(61, 't', 'float')], ['return f"{self.sahip}: {t:.2f} TL"']),
      { id: 7, t: 'cls', x: 1670, y: 40, w: 650, name: 'Fatura', inputs: [P(71, 'no', 'int'), P(72, 'kdv', 'float', '0.2')], props: [P(73, 'no', 'int'), P(74, 'kdv', 'float')] },
      F(8, 7, 8, 'genel', 'float', [P(81, 't', 'float')], ['return t * (1 + self.kdv)']),
      F(9, 7, 270, 'baslik', 'text', [], ['return "FATURA #" + str(self.no)']),
      { id: 20, t: 'inst', cls: 1, x: 250, y: 1000, w: 280, name: 'kalem' }, { id: 21, t: 'inst', cls: 1, x: 600, y: 1000, w: 280, name: 'defter' },
      I(101, 'text', 40, 'kalem_adi', 'Kalem'), I(102, 'float', 200, 'kalem_fiyat', '12.5'), I(103, 'int', 360, 'kalem_adet', '3'),
      I(107, 'text', 520, 'defter_adi', 'Defter'), I(108, 'float', 680, 'defter_fiyat', '8.0'), I(109, 'int', 840, 'defter_adet', '2'),
      I(104, 'float', 1000, 'kargo', '15.0'), I(105, 'text', 1160, 'musteri', 'Ayşe'), I(106, 'int', 1320, 'fatura_no', '1042'),
    ],
    conns: [
      { id: 201, from: '101|o', to: '20|i:11' }, { id: 202, from: '102|o', to: '20|i:12' }, { id: 203, from: '103|o', to: '20|i:13' },
      { id: 210, from: '107|o', to: '21|i:11' }, { id: 211, from: '108|o', to: '21|i:12' }, { id: 212, from: '109|o', to: '21|i:13' },
      { id: 204, from: '105|o', to: '4|i:41' }, { id: 205, from: '106|o', to: '7|i:71' },
      { id: 206, from: '20|m2', to: '5|a:51' }, { id: 213, from: '21|m2', to: '5|a:52' }, { id: 207, from: '104|o', to: '5|a:53' },
      { id: 208, from: '5|r', to: '6|a:61' }, { id: 209, from: '5|r', to: '8|a:81' },
    ],
  }
}
