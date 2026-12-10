import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Where /api/* is proxied. The monolithic server (../server) on 4001 by default; the end-to-end tests point this at
// their own test server instead, so they never touch the development database.
const API = process.env.EVSPOT_API_URL ?? "http://localhost:4001";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The end-to-end tests run a second dev server next to yours, so they keep their dependency cache apart from it.
  ...(process.env.EVSPOT_VITE_CACHE_DIR ? { cacheDir: process.env.EVSPOT_VITE_CACHE_DIR } : {}),
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // /api/auth/* goes straight to the monolithic server (../../server, port 4001).
      // Same origin in the browser, so httpOnly cookies just work.
      "/api/auth": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/auth/, "/auth") },
      // Feature modules on the same server: user (profile, notifications), admin, map (routing).
      "/api/user": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/user/, "/user") },
      "/api/admin": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/admin/, "/admin") },
      "/api/map": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/map/, "/map") },
      // Owner stations: list and add (the signed-in owner's own).
      "/api/stations": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/stations/, "/stations") },
      // A driver's cars: list, add, edit, remove and find nearby chargers.
      "/api/cars": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/cars/, "/cars") },
      // Walk-ins: a driver asks for a charger at a station, then pays for the session.
      "/api/walk-ins": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/walk-ins/, "/walk-ins") },
      // A driver's favorite stations: list, save and remove.
      "/api/favorites": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/favorites/, "/favorites") },
      // Driver wallet (balance, add money) and bookings (price, slots, booking, cancel).
      "/api/wallet": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/wallet/, "/wallet") },
      // Station owners: the bookings at their own stations, and their wallet (/api/owner/wallet).
      "/api/owner": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/owner/, "/owner") },
      "/api/bookings": { target: API, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/bookings/, "/bookings") },
    },
  },
});
