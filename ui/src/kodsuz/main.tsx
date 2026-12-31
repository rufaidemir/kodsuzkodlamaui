import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'bootstrap/dist/css/bootstrap.min.css'
import './kodsuz.css'
import { Canvas } from './Canvas.tsx'
import { getTheme, setTheme } from './theme.ts'

setTheme(getTheme())
createRoot(document.getElementById('root')!).render(<StrictMode><Canvas /></StrictMode>)
