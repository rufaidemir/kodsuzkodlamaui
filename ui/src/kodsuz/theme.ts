// Açık/koyu tema: <html data-bs-theme>; seçim `dimag:kodsuz:theme` ile saklanır.
const KEY = 'dimag:kodsuz:theme'
export type Theme = 'light' | 'dark'

export function getTheme(): Theme {
  try { return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}
export function setTheme(t: Theme): void {
  document.documentElement.setAttribute('data-bs-theme', t)
  try { window.localStorage.setItem(KEY, t) } catch { /* depolama kapalı */ }
}
