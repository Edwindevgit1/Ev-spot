import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Until the API gateway exists, /api/auth/* goes straight to the auth service
      // (server/auth-service). Same origin in the browser, so httpOnly cookies just work.
      '/api/auth': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/auth/, '/auth') },
    },
  },
})
