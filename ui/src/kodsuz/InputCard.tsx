import { KIND } from './engine.ts'
import { I } from './icons.tsx'
import { CardShell, Hnd } from './parts.tsx'
import type { InpNode } from './types.ts'
import { useK } from './ctx.tsx'

export function InputCard({ n }: { n: InpNode }) {
  const { st } = useK()
  const k = KIND[n.kind]
  return (
    <CardShell n={n} icon={k.icon} ph="degisken" runTitle="Değerini göster">
      <div className="mm-desc">Girdi · {k.label}</div>
      <div className="mm-row">
        <I n="sl" cls="mm-pi" /><span style={{ fontSize: '.76rem' }}>değer</span>
        <span className="mm-badge" style={{ cursor: 'default' }}>{k.type}</span>
        <span className="mm-grow" /><Hnd nid={n.id} hid="o" type={k.type} dir="out" />
      </div>
      <textarea className="mm-ta" value={n.value} placeholder={k.ph} onChange={(e) => st.edit<InpNode>(n.id, (x) => { x.value = e.target.value }, 'v' + n.id)} />
    </CardShell>
  )
}
