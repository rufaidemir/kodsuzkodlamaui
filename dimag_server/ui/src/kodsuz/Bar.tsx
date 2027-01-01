// Üst çubuk (çalıştır, tema), alt çubuk (geri al, yakınlaştır, sıfırla) ve palet.
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useK } from './ctx.tsx'
import { I } from './icons.tsx'
import { defColor, fileOf, nodeById } from './engine.ts'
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
      {st.scenario && <span className="mm-tbtn" style={{ cursor: 'default', borderStyle: 'dashed' }} title="Adresteki ?scenario= ile açılan örnek tuval: yalnız bu tarayıcıda tutulur, projeye yazılmaz. Kendi çalışman için adresi ?scenario olmadan aç."><I n="eye" />Örnek senaryo · kaydedilmez</span>}
      <ProjectBtn />
      <span className={'mm-tbtn run' + (allOn ? ' on' : '') + (s.running ? ' off' : '')} title="Tüm tuvali baştan sona çalıştır (oturum baştan başlar; nesneler sonra bellekte kalır)" onClick={() => void st.runNow('all')}><I n="play" />Çalıştır</span>
      <span className={'mm-tbtn run' + (sel && !s.running ? '' : ' off')} title="Seçili öğeyi, ona bağlanan verilerle çalıştır" onClick={() => { if (sel) void st.runNow(sel.id) }}><I n="play" />{sel ? sel.name + ' çalıştır' : 'Seçileni çalıştır'}</span>
      <span className="mm-tbtn" style={s.live ? undefined : { opacity: 0.45 }} title={(s.live ? 'Oturum açık: ' + s.live + ' nesne bellekte. Kartların ▶ düğmesi onların üstünde çalışır.' : 'Oturum boş: bellekte nesne yok.') + ' Tıkla: oturumu sıfırla (nesneler silinir).'}
        onClick={() => void st.resetSession()}><I n="redo" />Oturumu sıfırla{s.live ? ' · ' + s.live : ''}</span>
      <span className="mm-tbtn" title="Seçili kartları grupla (Ctrl+G) · çoklu seçim: Shift/Ctrl + tık ya da boş alanda sürükle · grubu çöz: Ctrl+Shift+G" onClick={() => st.group()}><I n="group" />Grupla</span>
      <span className="mm-tbtn" title="Değerleri gizle" onClick={() => st.clearRun()}><I n="x" />Temizle</span>
      <span className={'mm-tbtn' + (dark ? ' on' : '')} title="Koyu / açık tema" onClick={() => { const d = !dark; setDark(d); setTheme(d ? 'dark' : 'light') }}><I n="moon" />Koyu tema</span>
    </div>
  )
}

/** Dosya boyutu: 950 B · 6,9 KB · 157 MB. */
export const fsize = (n: number) => (n < 1024 ? n + ' B' : n < 1024 * 1024 ? (n / 1024).toFixed(1).replace('.', ',') + ' KB' : Math.round(n / 1024 / 1024) + ' MB')

const LIB_FIRST = 12    // arama yokken katalogda gösterilen öğe sayısı
const LIB_FOUND = 60    // aramada gösterilen en çok öğe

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
  const [q, setQ] = useState('')   // katalog araması (kütüphane adı ya da seçili kütüphanenin öğesi)
  const [np, setNp] = useState('')   // yeni dosya/klasör yolu
  const npRef = useRef<HTMLInputElement>(null)
  const [ren, setRen] = useState<string | null>(null)   // adı düzenlenen dosya
  const [open, setOpen] = useState<Record<string, boolean>>({})   // klasör elle açıldı/kapandı (yoksa: seçili ya da tuval dosyası içeren klasör açık)
  const [menu, setMenu] = useState<{ x: number; y: number; path: string; dir: string; own: boolean } | null>(null)   // dosyada sağ tık menüsü
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close); return () => window.removeEventListener('mousedown', close)
  }, [menu])
  if (!s.projMenu) return null
  const dirs = s.proj?.dirs ?? []
  const under = (d: string, p: string) => p === '' || d === p || d.startsWith(p + '/')
  const listed = new Set(s.tree.map((d) => d.dir))
  const wired = (id: number) => s.conns.some((c) => c.from.startsWith(id + '|') || c.to.startsWith(id + '|'))
  const found = s.libItems.filter((it) => it.name.toLowerCase().includes(q.trim().toLowerCase()))
  const shown = q.trim() ? found.slice(0, LIB_FOUND) : found.slice(0, LIB_FIRST)
  const libsFound = s.libs.filter((x) => x.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="mm-panel mm-left" style={{ width: s.leftW }}>
      <div className="mm-rsz r" title="Sürükle: paneli genişlet/daralt" onMouseDown={(e) => st.resizeStart(e, 'left')} />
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
          <form className="mm-projf" onSubmit={(e) => { e.preventDefault(); void st.newPath(np, 'file').then((ok) => { if (ok) setNp('') }) }}>
            <input ref={npRef} value={np} placeholder="Yeni ad (ör. urun ya da model/urun)" spellCheck={false} title="Dosya için .py kendiliğinden eklenir; boşluk ve tire alt çizgi olur. Enter: dosya oluşturur" onChange={(e) => setNp(e.target.value)} />
            <button type="submit" title="Bu adla Python dosyası oluştur"><I n="file" />Dosya</button>
            <button type="button" title="Bu adla paket klasörü (modül) oluştur" onClick={() => void st.newPath(np, 'dir').then((ok) => { if (ok) setNp('') })}><I n="folder" />Klasör</button>
          </form>
          {s.fsMsg && <div className={s.fsMsg.err ? 'mm-projerr' : 'mm-hintl'}>{s.fsMsg.text}</div>}
          <div className={'mm-tree files' + (s.dragging ? ' drop' : '')}>
            {s.tree.length === 0 && <div className="mm-hintl">Bu klasörde .py dosyası yok</div>}
            {s.tree.map((d) => {
              const own = dirs.includes(d.dir); const inh = !own && dirs.some((p) => under(d.dir, p))
              // girinti ve ad, ağaçta listelenen en yakın üst klasöre göredir (arada .py içermeyen klasör varsa adı yolda görünür: dimag_server/server)
              const segs = d.dir ? d.dir.split('/') : []; let up = 0; let depth = 0
              for (let i = 1; i < segs.length; i++) if (listed.has(segs.slice(0, i).join('/'))) { up = i; depth++ }
              const label = d.dir ? segs.slice(up).join('/') : '(kök)'
              const isOpen = open[d.dir] ?? (own || inh || d.files.some((f) => f.own))
              return (
                <div key={d.dir}>
                  <div className="mm-mi" data-drop={'d:' + d.dir} style={{ paddingLeft: 8 + 14 * depth }} title={'Tıkla: aç/kapat · kartı buraya bırak: bu klasörde kendi adıyla yeni dosyaya yazılır' + (inh ? ' · üst klasörle birlikte seçili' : '')}
                    onClick={() => setOpen((q) => ({ ...q, [d.dir]: !isOpen }))}>
                    <input type="checkbox" checked={own || inh} disabled={inh} title="Bu klasördeki sınıfları tuvalde göster" onClick={(e) => e.stopPropagation()} onChange={() => void st.toggleDir(d.dir)} />
                    <I n="folder" cls="mm-pi" /><span>{label}</span><span className="mm-grow" />
                    <span className="mm-x" title="Bu klasörde yeni dosya: adı yaz, Enter" onClick={(e) => { e.stopPropagation(); setNp(d.dir ? d.dir + '/' : ''); npRef.current?.focus() }}><I n="plus" /></span>
                    {d.dir && d.files.length === 0 && <span className="mm-x" title="Boş klasörü sil" onClick={(e) => { e.stopPropagation(); void st.removePath(d.dir, 'dir') }}><I n="trash" /></span>}
                    <span className="mm-mg">{d.files.length}</span>
                  </div>
                  {isOpen && d.files.map((f) => {
                    const path = (d.dir ? d.dir + '/' : '') + f.name; const mod = path.slice(0, -3).replace(/\//g, '.')
                    const cards = s.nodes.filter((n) => !(n.t === 'fn' && n.parent) && !(n.t === 'cls' && n.src) && !(n.t === 'inst' && n.reg && !wired(n.id)) && fileOf(n, s.nodes) === path)
                    return (
                      <div key={f.name}>
                        <div className={'mm-mi mm-fi' + (f.own ? ' own' : '')} data-drop={'f:' + path} style={{ paddingLeft: 30 + 14 * depth }}
                          onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, path, dir: d.dir, own: f.own }) }}
                          title={(f.own ? 'Tuvalin ürettiği dosya · ada çift tıkla: yeniden adlandır' : 'Elle yazılmış dosya: tuvalin kodu sonuna işaretli blok olarak eklenir') + ' · kartı buraya bırak: bu dosyaya yazılır · sağ tık: tuvale aç'}>
                          <I n="file" cls="mm-pi" />
                          {ren === path
                            ? <input className="mm-ren" autoFocus defaultValue={f.name.slice(0, -3)} spellCheck={false} onBlur={() => setRen(null)}
                                onKeyDown={(e) => { if (e.key === 'Escape') setRen(null); if (e.key === 'Enter') { const v = e.currentTarget.value; setRen(null); void st.renameFile(path, (d.dir ? d.dir + '/' : '') + v) } }} />
                            : <span onDoubleClick={() => { if (f.own) setRen(path) }}>{f.name}</span>}
                          <span className="mm-grow" />
                          {f.own && ren !== path && <span className="mm-x" title="Yeniden adlandır (ya da ada çift tıkla)" onClick={() => setRen(path)}><I n="text" /></span>}
                          {f.own && cards.length === 0 && <span className="mm-x" title="Boş dosyayı sil" onClick={() => void st.removePath(path, 'file')}><I n="trash" /></span>}
                          {cards.length > 0 && <span className="mm-mg">{cards.length}</span>}
                        </div>
                        {(own || inh) && s.reg.filter((c) => c.module === mod).map((c) => (
                          <div key={c.name} className="mm-mi" style={{ paddingLeft: 48 + 14 * depth }} title={(c.doc ? c.doc + ' · ' : '') + 'koddaki sınıf · tıkla: karta git · sürükle: tuvale yeni örnek'}
                            onMouseDown={(e) => st.paletteDown(e, c.name, '#7048e8', (at) => { if (at) st.addNode('reg', undefined, c.name, undefined, at); else st.focusReg(c.name) })}>
                            <I n="box" cls="mm-pi" style={{ color: '#7048e8' }} /><span>{c.name}</span>
                          </div>
                        ))}
                        {(own || inh) && s.regFns.filter((c) => c.module === mod).map((c) => (
                          <div key={'f' + c.name} className="mm-mi" style={{ paddingLeft: 48 + 14 * depth }} title={c.sig + (c.doc ? '\n' + c.doc : '') + '\n\nkoddaki fonksiyon · tıkla ya da tuvale sürükle: onu çağıran fonksiyon kartı'}
                            onMouseDown={(e) => st.paletteDown(e, c.name, '#2f9e44', (at) => st.addLib(c, at, c.module))}>
                            <I n="bolt" cls="mm-pi" style={{ color: '#2f9e44' }} /><span>{c.name}</span><span className="mm-grow" /><span className="mm-mg">{c.params.length || ''}</span>
                          </div>
                        ))}
                        {cards.map((n) => (
                          <div key={n.id} className="mm-mi" style={{ paddingLeft: 48 + 14 * depth }} title="Tuvaldeki kart · tıkla: karta git" onClick={() => st.focusNode(n.id)}>
                            <I n={n.t === 'cls' || n.t === 'inst' ? 'box' : n.t === 'fn' ? 'bolt' : 'sl'} cls="mm-pi" style={{ color: defColor(n) }} /><span>{n.name}</span>
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
          {s.fileWarn.map((w) => <div key={w} className="mm-projerr">{w}</div>)}
          <div className="mm-mg"><I n="data" /> Veri<span className="mm-grow" /><span title="Projenin veri klasörü">{s.dataDir}/ · {s.data.length} dosya</span></div>
          <div className="mm-tree">
            {s.data.length === 0 && <div className="mm-hintl">{s.dataDir}/ klasöründe dosya yok</div>}
            {s.data.map((f, i) => {
              const rel = f.path.slice(s.dataDir.length + 1); const cut = rel.lastIndexOf('/'); const dir = cut < 0 ? '' : rel.slice(0, cut); const name = rel.slice(cut + 1)
              const prev = i > 0 ? s.data[i - 1].path.slice(s.dataDir.length + 1) : ''; const pdir = prev.includes('/') ? prev.slice(0, prev.lastIndexOf('/')) : ''
              const stem = name.replace(/\.[^.]*$/, '').replace(/\W/g, '_').replace(/^(\d)/, '_$1') || 'veri'
              return (
                <div key={f.path}>
                  {dir && dir !== pdir && <div className="mm-mi mm-fi" style={{ paddingLeft: 8 }}><I n="folder" cls="mm-pi" /><span>{dir}</span></div>}
                  <div className={'mm-mi' + (s.dataSel === f.path ? ' on' : '')} style={{ paddingLeft: dir ? 30 : 8 }} title={f.path + ' · tıkla: içeriği kod panelinde gör · tuvale sürükle: dosya yolunu taşıyan metin girdisi'}
                    onMouseDown={(e) => st.paletteDown(e, name, '#f59f00', (at) => { if (at) st.addNode('inp', 'text', stem, f.path, at); else st.set({ dataSel: f.path, sel: null, sels: [] }) })}>
                    <I n="data" cls="mm-pi" style={{ color: '#f59f00' }} /><span>{name}</span><span className="mm-grow" /><span className="mm-mg">{fsize(f.size)}</span>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="mm-hintl">Kartı bir dosyaya ya da klasöre sürükle: oraya yazılır. Atanmamış kartlar kodsuz_tasarim.py dosyasına gider.</div>
          <div className="mm-mi" title="Projeyi bırak; tarayıcıdaki tuvale dön" onClick={() => void st.setProject('')}><I n="x" cls="mm-pi" /><span>Projeyi kapat</span></div>
        </>
      )}
      {menu && (
        <div className="mm-menu mm-ctx" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="mm-mi" title={menu.own ? 'Bu dosyaya yazılan kartlara git' : 'Dosyadaki sınıfları ve fonksiyonları tuvale kart olarak al; sınıflardaki değişiklikler bu dosyaya yazılır'}
            onClick={() => { const m = menu; setMenu(null); void st.openFile(m.path, m.dir) }}><I n="exit" cls="mm-pi" /><span>{menu.own ? 'Kartlarına git' : 'Aç: içeriği tuvale al'}</span></div>
          {menu.own && <div className="mm-mi" title="Dosyanın adını değiştir" onClick={() => { setRen(menu.path); setMenu(null) }}><I n="pen" cls="mm-pi" /><span>Yeniden adlandır</span></div>}
        </div>
      )}
      <div className="mm-mg"><I n="bolt" /> Kütüphaneler<span className="mm-grow" />
        {s.py && <span title={'Kod bu Python ile çalışır: ' + s.py.path}>{s.py.own ? 'proje ortamı' : 'sunucu ortamı'}</span>}</div>
      {!s.lib ? (
        <>
          <form className="mm-projf" onSubmit={(e) => { e.preventDefault(); void st.pickLib(q); setQ('') }}>
            <input value={q} placeholder={s.libs.length + ' kütüphane içinde ara (ya da torch.nn yaz)'} spellCheck={false} title="Bu ortamda kurulu kütüphaneler; alt modül adı yazıp Enter'a basılabilir" onChange={(e) => setQ(e.target.value)} />
          </form>
          {s.libErr && <div className="mm-projerr">{s.libErr}</div>}
          <div className="mm-tree">
            {libsFound.map((x) => (
              <div key={x} className="mm-mi" title={x + ' fonksiyonlarını göster'} onClick={() => { void st.pickLib(x); setQ('') }}><I n="box" cls="mm-pi" style={{ color: '#2f9e44' }} /><span>{x}</span></div>
            ))}
            {s.libs.length > 0 && libsFound.length === 0 && <div className="mm-hintl">Kurulu değil; alt modülse Enter'a bas</div>}
          </div>
        </>
      ) : (
        <>
          <div className="mm-mi" title="Kütüphane listesine dön" onClick={() => { void st.pickLib(''); setQ('') }}><I n="arrow" cls="mm-pi" /><b>{s.lib}</b></div>
          {!s.libBusy && !s.libErr && (
            <div className="mm-projf"><input value={q} placeholder={s.libItems.length + ' öğe içinde ara'} spellCheck={false} onChange={(e) => setQ(e.target.value)} /></div>
          )}
          {s.libBusy && <div className="mm-hintl">Yükleniyor…</div>}
          {s.libErr && <div className="mm-projerr">{s.libErr}</div>}
          {!s.libBusy && (
            <div className="mm-tree">
              {shown.map((it) => (
                <div key={it.name} className="mm-mi" title={it.sig + (it.doc ? '\n' + it.doc : '') + '\n\ntıkla ya da tuvale sürükle-bırak'}
                  onMouseDown={(e) => st.paletteDown(e, it.name, '#2f9e44', (at) => st.addLib(it, at))}>
                  <I n={it.kind === 'cls' ? 'box' : 'bolt'} cls="mm-pi" style={{ color: '#2f9e44' }} /><span>{it.name}</span><span className="mm-grow" /><span className="mm-mg">{it.params.length || ''}</span>
                </div>
              ))}
              {found.length > shown.length && <div className="mm-hintl">+{found.length - shown.length} öğe daha · arama kutusuyla bul</div>}
              {found.length === 0 && !s.libErr && <div className="mm-hintl">Eşleşen öğe yok</div>}
            </div>
          )}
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

const PAL: { t: 'cls' | 'fn' | 'inp' | 'view'; kind?: Kind; name?: string; value?: string; icon: string; text: string; color: string }[] = [
  { t: 'cls', icon: 'box', text: 'Sınıf', color: '#4c6ef5' },
  { t: 'fn', icon: 'bolt', text: 'Fonksiyon', color: '#2f9e44' },
  { t: 'inp', kind: 'text', name: 'metin', value: '', icon: 'text', text: 'Metin', color: '#2f9e44' },
  { t: 'inp', kind: 'int', name: 'sayi', value: '0', icon: 'hash', text: 'Tam sayı', color: '#2f9e44' },
  { t: 'inp', kind: 'float', name: 'ondalik', value: '0.0', icon: 'float', text: 'Ondalık', color: '#2f9e44' },
  { t: 'inp', kind: 'list', name: 'liste', value: '1, 2, 3', icon: 'list', text: 'Liste', color: '#2f9e44' },
  { t: 'view', icon: 'eye', text: 'Görüntüleyici', color: '#f59f00' },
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
