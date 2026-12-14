import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: same-origin proxy to the local Axum API (biblia §03).
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } },
  },
})
