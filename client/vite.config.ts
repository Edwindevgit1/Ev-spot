import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Where /api/auth/* is proxied: the auth service (../auth-service), on 4003 by default.
const AUTH = process.env.EVSPOT_AUTH_URL ?? "http://localhost:4003";
// Where accounts are proxied: the user service (../user-service), on 4004 by default.
const USER = process.env.EVSPOT_USER_URL ?? "http://localhost:4004";
/**
 * The addresses the user service answers: the profile, a driver's cars, and the admin pages that list, block and approve
 * accounts and show an account's cars. A car's nearby chargers are the station service's. The same list as in Caddyfile.
 */
export const USER_SERVICE_PATHS =
  "^/api/(user/profile|cars(/[^/?]+)?|admin/(users|owners)|admin/users/[^/?]+(/cars)?|admin/(users|admins|owners)/[^/?]+/(block|unblock|make-admin|remove|approve|reject))(\\?.*)?$";
// Where stations are managed: the station service (../station-service), on 4006 by default.
const STATION = process.env.EVSPOT_STATION_URL ?? "http://localhost:4006";
/**
 * The addresses the station service answers: an owner's own stations, the admin's station review and the admin page for one
 * owner, and what a driver reads of stations: the map, directions, favorites and a car's nearby chargers. The same list as in
 * Caddyfile.
 */
export const STATION_SERVICE_PATHS = "^/api/((stations|admin/stations|favorites)(/[^?]*)?|admin/owners/[^/?]+|map/(stations|route)|cars/[^/?]+/nearby-stations)(\\?.*)?$";
// Where bookings and walk-ins are served: the booking service (../booking-service), on 4007 by default.
const BOOKING = process.env.EVSPOT_BOOKING_URL ?? "http://localhost:4007";
/**
 * The addresses the booking service answers: bookings and walk-ins (a driver's and an owner's), the admin's write-offs,
 * stuck payments and one driver's bookings, and charger availability. The rest of /api/owner, /api/admin and /api/map is
 * elsewhere. The same list as in Caddyfile.
 */
export const BOOKING_SERVICE_PATHS =
  "^/api/((bookings|walk-ins|owner/bookings|owner/walk-ins)(/[^?]*)?|admin/(bookings|walk-ins)/[^/?]+/write-off|admin/payments/attention|admin/users/[^/?]+/bookings|map/stations/availability)(\\?.*)?$";
// Where charger reports and live progress are served: the charging service (../charging-service), on 4008 by default.
const CHARGING = process.env.EVSPOT_CHARGING_URL ?? "http://localhost:4008";
/** The addresses the charging service answers: what chargers report, and reading it back. The same list as in Caddyfile. */
export const CHARGING_SERVICE_PATHS = "^/api/(charger|charging|owner/charging)(/[^?]*)?(\\?.*)?$";
// Where wallets are served: the wallet service (../wallet-service), on 4009 by default.
const WALLET = process.env.EVSPOT_WALLET_URL ?? "http://localhost:4009";
/**
 * The addresses the wallet service answers: a driver's and an owner's own wallet, and the admin's payments ledger and one
 * account's transactions. The same list as in Caddyfile.
 */
export const WALLET_SERVICE_PATHS = "^/api/((wallet|owner/wallet)(/[^?]*)?|admin/payments/ledger|admin/users/[^/?]+/transactions)(\\?.*)?$";
// Where owners' plans are served: the subscription service (../subscription-service), on 4011 by default.
const SUBSCRIPTION = process.env.EVSPOT_SUBSCRIPTION_URL ?? "http://localhost:4011";
/**
 * The addresses the subscription service answers: an owner's own plan, and the admin's plans, owners, summary and one
 * owner's subscription. The same list as in Caddyfile.
 */
export const SUBSCRIPTION_SERVICE_PATHS =
  "^/api/(owner/subscription/(plans|current|history|select|cancel|commission/accept)|admin/subscriptions/(plans|owners|summary)(/[^?]*)?|admin/owners/[^/?]+/subscription)(\\?.*)?$";
// Where plan payments are served: the payment service (../payment-service), on 4010 by default.
const PAYMENT = process.env.EVSPOT_PAYMENT_URL ?? "http://localhost:4010";
/**
 * The addresses the payment service answers: paying for a plan, an owner's commissions, the admin's dashboard, payments and
 * revenue, and the payment gateway's reports. The same list as in Caddyfile.
 */
export const PAYMENT_SERVICE_PATHS = "^/api/(owner/subscription/(fixed|payments|commissions)(/[^?]*)?|admin/subscriptions/(payments|revenue|commissions)|admin/dashboard|webhooks(/[^?]*)?)(\\?.*)?$";
// Where /api/user/notifications is proxied: the notification service (../notification-service), on 4005 by default.
const NOTIFICATION = process.env.EVSPOT_NOTIFICATION_URL ?? "http://localhost:4005";
// Where messages between drivers and station owners are served: the chat service (../chat-service), on 4012 by default.
const CHAT = process.env.EVSPOT_CHAT_URL ?? "http://localhost:4012";
// Where /api/agent/* is proxied: the AI charging agent (../agent-service), a separate service on 4002 by default.
const AGENT = process.env.EVSPOT_AGENT_URL ?? "http://localhost:4002";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The end-to-end tests run a second dev server next to yours, so they keep their dependency cache apart from it.
  ...(process.env.EVSPOT_VITE_CACHE_DIR ? { cacheDir: process.env.EVSPOT_VITE_CACHE_DIR } : {}),
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Accounts and cars: the user service.
      [USER_SERVICE_PATHS]: { target: USER, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Stations, the map and favorites: the station service.
      [STATION_SERVICE_PATHS]: { target: STATION, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Bookings and walk-ins: the booking service.
      [BOOKING_SERVICE_PATHS]: { target: BOOKING, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Charger reports and live progress: the charging service.
      [CHARGING_SERVICE_PATHS]: { target: CHARGING, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Wallets: the wallet service.
      [WALLET_SERVICE_PATHS]: { target: WALLET, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Owners' plans: the subscription service.
      [SUBSCRIPTION_SERVICE_PATHS]: { target: SUBSCRIPTION, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Plan payments and the admin dashboard: the payment service.
      [PAYMENT_SERVICE_PATHS]: { target: PAYMENT, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Signing in: the auth service. Same origin in the browser, so httpOnly cookies just work.
      "/api/auth": { target: AUTH, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/auth/, "/auth") },
      // A person's notifications: the notification service.
      "/api/user/notifications": { target: NOTIFICATION, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // Messages and their live stream: the chat service.
      "/api/chat": { target: CHAT, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
      // The AI charging agent. Same origin in the browser, so the driver's session cookies reach it; the agent relays only the
      // access cookie to the services it asks, to act as that driver.
      "/api/agent": { target: AGENT, changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/agent/, "") },
    },
  },
});
