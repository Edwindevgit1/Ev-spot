import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // /api/auth/* goes straight to the monolithic server (../../server, port 4001).
      // Same origin in the browser, so httpOnly cookies just work.
      '/api/auth': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/auth/, '/auth') },
      // Feature modules on the same server: user (profile, notifications), admin, map (routing).
      '/api/user': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/user/, '/user') },
      '/api/admin': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/admin/, '/admin') },
      '/api/map': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/map/, '/map') },
      // Owner stations: list and add (the signed-in owner's own).
      '/api/stations': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/stations/, '/stations') },
      // A driver's cars: list, add, edit, remove and find nearby chargers.
      '/api/cars': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/cars/, '/cars') },
      // Driver wallet (balance, add money) and bookings (price, slots, booking, cancel).
      '/api/wallet': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/wallet/, '/wallet') },
      // Station owners: the bookings at their own stations, and their wallet (/api/owner/wallet).
      '/api/owner': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/owner/, '/owner') },
      '/api/bookings': { target: 'http://localhost:4001', changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/bookings/, '/bookings') },
    },
  },
})
