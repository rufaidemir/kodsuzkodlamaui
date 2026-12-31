import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// geliştirme: arayüz 5173'te, API 8000'de (python -m server)
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
