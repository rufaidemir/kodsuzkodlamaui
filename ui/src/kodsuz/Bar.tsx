// Üst çubuk (çalıştır, tema), alt çubuk (geri al, yakınlaştır, sıfırla) ve palet.
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { nodeById } from './engine.ts'
import { getTheme, setTheme } from './theme.ts'
import type { Kind } from './types.ts'

const acc = (c: string) => ({ '--accent': c }) as CSSProperties

export function TopBar() {
  const { s, st } = useK()
  const [dark, setDark] = useState(getTheme() === 'dark')
  const sel = nodeById(s.nodes, s.sel)
  const allOn = s.ran?.root === 'all'
  return (
    <div className="mm-top">
      <I n="code" style={{ fontSize: '1.2rem', color: '#4c6ef5' }} />
      <b>Kodsuz Kodlama</b>
      <small>Kartı sürükle · kenar ve köşelerden boyutlandır · fonksiyonu sınıfın içine bırak · girdiler solda, çıktılar sağda · girdideki içi boş tutamaç sınıfın fonksiyonlarına verir</small>
      <span className="mm-grow" />
      <ProjectBtn />
      <span className={'mm-tbtn run' + (allOn ? ' on' : '') + (s.running ? ' off' : '')} title="Tüm tuvali baştan sona çalıştır" onClick={() => void st.runNow('all')}><I n="play" />Çalıştır</span>
      <span className={'mm-tbtn run' + (sel && !s.running ? '' : ' off')} title="Seçili öğeyi, ona bağlanan verilerle çalıştır" onClick={() => { if (sel) void st.runNow(sel.id) }}><I n="play" />{sel ? sel.name + ' çalıştır' : 'Seçileni çalıştır'}</span>
      <span className="mm-tbtn" title="Değerleri gizle" onClick={() => st.clearRun()}><I n="x" />Temizle</span>
      <span className={'mm-tbtn' + (dark ? ' on' : '')} title="Koyu / açık tema" onClick={() => { const d = !dark; setDark(d); setTheme(d ? 'dark' : 'light') }}><I n="moon" />Koyu tema</span>
    </div>
  )
}

/** Üst çubuktaki düğme: sol paneli (proje dosya gezgini) açar/kapatır. */
function ProjectBtn() {
  const { s, st } = useK()
  const name = s.proj ? s.proj.root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : null
  return (
    <span className={'mm-tbtn' + (s.projMenu ? ' on' : '')} title={s.proj ? 'Proje: ' + s.proj.root : 'Kendi sınıflarını görmek için proje klasörü seç'} onClick={() => st.set((q) => ({ projMenu: !q.projMenu, projErr: null }))}>
      <I n="folder" />{name ?? 'Proje seç'}
    </span>
  )
}

/** Sol panel: proje klasörü + dosya gezgini. İşaretli klasörlerin (alt klasörleriyle) sınıfları tuvalde görünür; sınıf satırı tıklanınca kartına gidilir, sürüklenince yeni örnek eklenir. */
export function ProjectPanel() {
  const { s, st } = useK()
  const [root, setRoot] = useState(s.proj?.root ?? '')
  if (!s.projMenu) return null
  const dirs = s.proj?.dirs ?? []
  const under = (d: string, p: string) => p === '' || d === p || d.startsWith(p + '/')
  return (
    <div className="mm-panel mm-left">
      <div className="mm-ph"><I n="folder" style={{ color: '#7048e8' }} />Proje<span className="mm-grow" />
        <span className="mm-x" title="Paneli kapat" onClick={() => st.set({ projMenu: false })}><I n="x" /></span></div>
      <form className="mm-projf" onSubmit={(e) => { e.preventDefault(); void st.setProject(root) }}>
        <input value={root} placeholder="Klasör yolu (ör. C:\Projeler\...)" spellCheck={false} title="Proje klasörünün tam yolu" onChange={(e) => setRoot(e.target.value)} />
        <button type="submit" title="Bu klasörü proje olarak aç"><I n="play" />Aç</button>
      </form>
      {s.projErr && <div className="mm-projerr">{s.projErr}</div>}
      {!s.proj && <div className="mm-hintl">Klasör seçince içindeki Python sınıfları burada listelenir.</div>}
      {s.proj && (
        <>
          <div className="mm-mg"><I n="list" /> Dosyalar</div>
          <div className="mm-tree">
            {s.tree.length === 0 && <div className="mm-hintl">Bu klasörde .py dosyası yok</div>}
            {s.tree.map((d) => {
              const own = dirs.includes(d.dir); const inh = !own && dirs.some((p) => under(d.dir, p)); const depth = d.dir ? d.dir.split('/').length - 1 : 0
              const files = own || inh ? [...new Set(s.reg.filter((c) => (c.module.includes('.') ? c.module.slice(0, c.module.lastIndexOf('.')).replace(/\./g, '/') : '') === d.dir).map((c) => c.module))] : []
              return (
                <div key={d.dir}>
                  <label className="mm-mi" style={{ paddingLeft: 8 + 14 * depth }} title={d.files + ' .py dosyası' + (inh ? ' · üst klasörle birlikte seçili' : '')}>
                    <input type="checkbox" checked={own || inh} disabled={inh} onChange={() => void st.toggleDir(d.dir)} />
                    <I n="folder" cls="mm-pi" /><span>{d.dir ? d.dir.split('/').pop() : '(kök)'}</span><span className="mm-grow" /><span className="mm-mg">{d.files}</span>
                  </label>
                  {files.map((m) => (
                    <div key={m}>
                      <div className="mm-mi mm-fi" style={{ paddingLeft: 30 + 14 * depth }}><I n="file" cls="mm-pi" /><span>{m.split('.').pop()}.py</span></div>
                      {s.reg.filter((c) => c.module === m).map((c) => (
                        <div key={c.name} className="mm-mi" style={{ paddingLeft: 48 + 14 * depth }} title={(c.doc ? c.doc + ' · ' : '') + 'tıkla: karta git · sürükle: tuvale yeni örnek'}
                          onMouseDown={(e) => st.paletteDown(e, c.name, '#7048e8', (at) => { if (at) st.addNode('reg', undefined, c.name, undefined, at); else st.focusReg(c.name) })}>
                          <I n="box" cls="mm-pi" style={{ color: '#7048e8' }} /><span>{c.name}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
          <div className="mm-hintl">Tuval bu klasöre otomatik yazılır: kodsuz_tasarim.json + .py</div>
          <div className="mm-mi" title="Projeyi bırak; tarayıcıdaki tuvale dön" onClick={() => void st.setProject('')}><I n="x" cls="mm-pi" /><span>Projeyi kapat</span></div>
        </>
      )}
    </div>
  )
}

export function BottomBar() {
  const { s, st } = useK()
  return (
    <>
      <div className="mm-bar">
        <span className={s.past.length ? '' : 'off'} title="Geri al (Ctrl+Z)" onClick={() => st.undo()}><I n="undo" /></span>
        <span className={s.future.length ? '' : 'off'} title="Yinele (Ctrl+Y)" onClick={() => st.redo()}><I n="redo" /></span><i />
        <span title="Uzaklaştır" onClick={() => st.zoomBy(1 / 1.2)}><I n="minus" /></span><b>{Math.round(s.view.k * 100)}%</b><span title="Yakınlaştır" onClick={() => st.zoomBy(1.2)}><I n="plus" /></span>
        <span title="Sığdır" onClick={() => st.fit()}><I n="fit" /></span><i />
        <span title="Tuvali sıfırla" onClick={() => st.set({ rst: true })}><I n="trash" /></span>
      </div>
      {s.rst && (
        <div className="mm-rst">Tuval başlangıca dönsün mü?
          <button onClick={() => st.reset()}>sıfırla</button><button onClick={() => st.set({ rst: false })}>vazgeç</button></div>
      )}
    </>
  )
}

const PAL: { t: 'cls' | 'fn' | 'inp'; kind?: Kind; name?: string; value?: string; icon: string; text: string; color: string }[] = [
  { t: 'cls', icon: 'box', text: 'Sınıf', color: '#4c6ef5' },
  { t: 'fn', icon: 'bolt', text: 'Fonksiyon', color: '#2f9e44' },
  { t: 'inp', kind: 'text', name: 'metin', value: '', icon: 'text', text: 'Metin', color: '#2f9e44' },
  { t: 'inp', kind: 'int', name: 'sayi', value: '0', icon: 'hash', text: 'Tam sayı', color: '#2f9e44' },
  { t: 'inp', kind: 'float', name: 'ondalik', value: '0.0', icon: 'float', text: 'Ondalık', color: '#2f9e44' },
  { t: 'inp', kind: 'list', name: 'liste', value: '1, 2, 3', icon: 'list', text: 'Liste', color: '#2f9e44' },
]

export function Palette() {
  const { s, st } = useK()
  return (
    <div className="mm-pal">
      {PAL.map((p) => (
        <span key={p.text} className="mm-pp" style={acc(p.color)} title="Tıkla ya da tuvale sürükle-bırak"
          onMouseDown={(e) => st.paletteDown(e, p.text, p.color, (at) => st.addNode(p.t, p.kind, p.name, p.value, at))}><I n={p.icon} />{p.text}</span>
      ))}
      {s.reg.length > 0 && (
        <span className="mm-regw">
          <span className="mm-pp" style={acc('#7048e8')} onClick={() => st.set((q) => ({ regMenu: !q.regMenu }))}><I n="box" />Hazır sınıflar<I n="chev" /></span>
          {s.regMenu && (
            <div className="mm-menu">{s.reg.map((c) => (
              <div key={c.name} className="mm-mi" title={c.doc || 'Tıkla ya da tuvale sürükle-bırak'}
                onMouseDown={(e) => st.paletteDown(e, c.name, '#7048e8', (at) => { st.addNode('reg', undefined, c.name, undefined, at); st.set({ regMenu: false }) })}>
                <I n="box" cls="mm-pi" /><span>{c.name}</span><span className="mm-grow" /><span className="mm-mg">{c.module}</span>
              </div>
            ))}</div>
          )}
        </span>
      )}
    </div>
  )
}
