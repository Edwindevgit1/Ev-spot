import { defineConfig, devices } from "@playwright/test";
import "./support/testDay";

/**
 * End-to-end tests for EV Spot. Playwright starts its own servers, on their own ports, so the tests never touch the
 * development servers or the development databases:
 *
 *   API      http://localhost:4101  server/src/test/e2eServer.ts: the real app on the throwaway MongoDB database
 *                                   evspot_e2e_test (local port 27018), seeded with test accounts. Emails stay in memory.
 *                                   Also a mail server on 4106 that keeps the emailed codes for the tests.
 *   Auth     http://localhost:4105  the real auth service (auth-service/), built for production, on evspot_auth_e2e_test.
 *   User     http://localhost:4107  the real user service (user-service/), built for production, on evspot_user_e2e_test. It
 *                                   keeps the API's copy of every account up to date. The API seeds the accounts in all three.
 *   Notify   http://localhost:4108  the real notification service (notification-service/) on evspot_notification_e2e_test.
 *                                   It stores the API's notices and sends the auth service's emails to the mail server.
 *   Stations http://localhost:4109  the real station service (station-service/) on evspot_station_e2e_test. It sends every
 *                                   station change to the API's copy. The API seeds the stations in both.
 *   Booking  http://localhost:4110  the real booking service (booking-service/) on evspot_booking_e2e_test. Its car
 *                                   and station calls go to the API above, which keeps its copy of bookings.
 *   Charging http://localhost:4111  the real charging service (charging-service/) on evspot_charging_e2e_test. It asks the
 *                                   booking service who is on a charger and gives it the energy measured.
 *   Wallet   http://localhost:4112  the real wallet service (wallet-service/) on evspot_wallet_e2e_test, with test top-ups on.
 *                                   The booking service and the API take and give money through it.
 *   Payment  http://localhost:4113  the real payment service (payment-service/) on evspot_payment_e2e_test, with test payments on.
 *                                   Plan payments and the commission are here.
 *   Plans    http://localhost:4114  the real subscription service (subscription-service/) on evspot_subscription_e2e_test.
 *                                   Owners' plans are here. The API seeds the owner's plan in it.
 *   Chat     http://localhost:4115  the real chat service (chat-service/) on evspot_chat_e2e_test. It asks the booking service
 *                                   who the driver and the owner of a session are.
 *   Doubles  http://localhost:4103  agent-service/src/test/e2e_doubles.py: the agent's two outside systems replaced, a
 *            http://localhost:4104  transparent proxy to the API and booking service (it can lose or delay one booking answer), and a
 *                                   scripted model that speaks the Ollama API. No real language model is used.
 *   Agent    http://localhost:4102  the real, unchanged agent service (agent-service/src/server.py) on its throwaway database
 *                                   evspot_agent_e2e_test, calling EV Spot through the proxy and the scripted model.
 *   Web      http://localhost:5273  the real client (Vite), with /api proxied to the API, /api/auth to the auth service, accounts to the user
 *                                   service, bookings and walk-ins to the booking service, wallets to the wallet service, plans to the subscription service, plan payments to the payment service, charger reports to the charging service and /api/agent to the agent.
 *
 * Run: `npm test` here (needs the test MongoDB on 27018, like the server's integration tests).
 */
const API_URL = "http://localhost:4101";
const AUTH_URL = "http://localhost:4105";
const USER_URL = "http://localhost:4107";
const NOTIFICATION_URL = "http://localhost:4108";
const STATION_URL = "http://localhost:4109";
const BOOKING_URL = "http://localhost:4110";
const CHARGING_URL = "http://localhost:4111";
const WALLET_URL = "http://localhost:4112";
const PAYMENT_URL = "http://localhost:4113";
const SUBSCRIPTION_URL = "http://localhost:4114";
const CHAT_URL = "http://localhost:4115";
const AGENT_URL = "http://localhost:4102";
const DOUBLES_URL = "http://localhost:4103";
const WEB_URL = "http://localhost:5273";
// The agent service's interpreter: its virtual environment, or AGENT_PYTHON (CI installs into the runner's Python).
const AGENT_PYTHON = process.env.AGENT_PYTHON ?? ".venv/bin/python";

export default defineConfig({
  testDir: "./tests",
  // The tests share one seeded database and walk through stateful journeys, so they run one at a time, in file order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./support/global-setup.ts",
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
  webServer: [
    {
      command: "npm run e2e:server",
      cwd: "../server",
      url: `${API_URL}/health`,
      // Never reuse whatever happens to be on the port: it could be pointing at real data.
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
    },
    {
      // The real auth service, as it runs in production. APP_ENV=test: no rate limits, and cookies that work over http.
      command: "npm run build && npx next start --port 4105",
      cwd: "../auth-service",
      url: `${AUTH_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_auth_e2e_test",
        // The same as in server/src/test/e2eServer.ts.
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        BCRYPT_SALT_ROUNDS: "4",
        USER_SERVICE_URL: USER_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        INTERNAL_SERVICE_KEY: "",
        GOOGLE_CLIENT_ID: "",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real notification service, as it runs in production. Emails go to the API's mail server on 4106.
      command: "npm run build && npx next start --port 4108",
      cwd: "../notification-service",
      url: `${NOTIFICATION_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_notification_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        INTERNAL_SERVICE_KEY: "",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "4106",
        SMTP_USER: "",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real user service, as it runs in production. It sends every account change to the API's copy.
      command: "npm run build && npx next start --port 4107",
      cwd: "../user-service",
      url: `${USER_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_user_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        AUTH_SERVICE_URL: AUTH_URL,
        SERVER_URL: API_URL,
        INTERNAL_SERVICE_KEY: "",
        SYNC_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real station service, as it runs in production. It sends every station change to the API's copy.
      command: "npm run build && npx next start --port 4109",
      cwd: "../station-service",
      url: `${STATION_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_station_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        SERVER_URL: API_URL,
        INTERNAL_SERVICE_KEY: "",
        SYNC_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real booking service, as it runs in production. It sends every booking and walk-in to the API's copy.
      command: "npm run build && npx next start --port 4110",
      cwd: "../booking-service",
      url: `${BOOKING_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_booking_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        SERVER_URL: API_URL,
        WALLET_SERVICE_URL: WALLET_URL,
        PAYMENT_SERVICE_URL: PAYMENT_URL,
        SUBSCRIPTION_SERVICE_URL: SUBSCRIPTION_URL,
        USER_SERVICE_URL: USER_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        INTERNAL_SERVICE_KEY: "",
        AGENT_SERVICE_KEY: "",
        // No sweeps: each test drives the steps itself.
        SWEEP_INTERVAL_MS: "0",
        SYNC_INTERVAL_MS: "1000",
        NOTIFICATION_RELAY_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real chat service, as it runs in production.
      command: "npm run build && npx next start --port 4115",
      cwd: "../chat-service",
      url: `${CHAT_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_chat_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        BOOKING_SERVICE_URL: BOOKING_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        INTERNAL_SERVICE_KEY: "",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real charging service, as it runs in production. The tests play the charger.
      command: "npm run build && npx next start --port 4111",
      cwd: "../charging-service",
      url: `${CHARGING_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_charging_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        BOOKING_SERVICE_URL: BOOKING_URL,
        INTERNAL_SERVICE_KEY: "",
        REPORT_RETRY_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real wallet service, as it runs in production, with test top-ups on.
      command: "npm run build && npx next start --port 4112",
      cwd: "../wallet-service",
      url: `${WALLET_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_wallet_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        SERVER_URL: API_URL,
        INTERNAL_SERVICE_KEY: "",
        PAYMENTS_SIMULATED: "true",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real payment service, as it runs in production, with test plan payments on.
      command: "npm run build && npx next start --port 4113",
      cwd: "../payment-service",
      url: `${PAYMENT_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_payment_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        WALLET_SERVICE_URL: WALLET_URL,
        SUBSCRIPTION_SERVICE_URL: SUBSCRIPTION_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        SERVER_URL: API_URL,
        INTERNAL_SERVICE_KEY: "",
        PAYMENTS_SIMULATED: "true",
        NOTIFICATION_RELAY_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real subscription service, as it runs in production.
      command: "npm run build && npx next start --port 4114",
      cwd: "../subscription-service",
      url: `${SUBSCRIPTION_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_subscription_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        PAYMENT_SERVICE_URL: PAYMENT_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        SERVER_URL: API_URL,
        INTERNAL_SERVICE_KEY: "",
        NOTIFICATION_RELAY_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      command: `${AGENT_PYTHON} -m src.test.e2e_doubles`,
      cwd: "../agent-service",
      url: `${DOUBLES_URL}/__doubles/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_API_URL: API_URL, E2E_BOOKING_URL: BOOKING_URL, E2E_WALLET_URL: WALLET_URL, E2E_DOUBLES_LOG: process.env.E2E_DOUBLES_LOG ?? "" },
      stdout: "pipe",
    },
    {
      // The real agent service, unchanged. Its database is a throwaway test one (the service refuses any database not named
      // evspot_agent*, and the doubles refuse any that is not a local *_test one when they clear it).
      command: `${AGENT_PYTHON} -m src.server`,
      cwd: "../agent-service",
      url: `${AGENT_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
      env: {
        NODE_ENV: "test",
        PORT: "4102",
        MONGODB_URI: "mongodb://127.0.0.1:27018/evspot_agent_e2e_test",
        EVSPOT_API_URL: DOUBLES_URL,
        AUTH_SERVICE_URL: AUTH_URL,
        BOOKING_SERVICE_URL: DOUBLES_URL,
        WALLET_SERVICE_URL: DOUBLES_URL,
        OLLAMA_URL: "http://localhost:4104",
        LOG_LEVEL: process.env.E2E_AGENT_LOG_LEVEL ?? "warn",
      },
    },
    {
      // --bypass-lock: Vite refuses a second dev server for one project by default. This one has its own port, API
      // and cache directory, so it does not get in the way of a development server that is already running.
      command: "npx vite --port 5273 --strictPort --bypass-lock",
      cwd: "../client",
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      // Empty values switch off Google sign-in and Google map tiles, so no third-party script is loaded.
      env: {
        EVSPOT_API_URL: API_URL,
        EVSPOT_AUTH_URL: AUTH_URL,
        EVSPOT_USER_URL: USER_URL,
        EVSPOT_NOTIFICATION_URL: NOTIFICATION_URL,
        EVSPOT_STATION_URL: STATION_URL,
        EVSPOT_BOOKING_URL: BOOKING_URL,
        EVSPOT_CHARGING_URL: CHARGING_URL,
        EVSPOT_WALLET_URL: WALLET_URL,
        EVSPOT_PAYMENT_URL: PAYMENT_URL,
        EVSPOT_SUBSCRIPTION_URL: SUBSCRIPTION_URL,
        EVSPOT_CHAT_URL: CHAT_URL,
        EVSPOT_AGENT_URL: AGENT_URL,
        EVSPOT_VITE_CACHE_DIR: "node_modules/.vite-e2e",
        VITE_GOOGLE_CLIENT_ID: "",
        VITE_GOOGLE_MAPS_API_KEY: "",
      },
    },
  ],
});
