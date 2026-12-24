import { defineConfig, devices } from "@playwright/test";
import { RAZORPAY_TEST_KEYS } from "./support/razorpayKeys";
import "./support/testDay";

/**
 * End-to-end tests for EV Spot. Playwright starts its own servers, on their own ports, so the tests never touch the
 * development servers or the development databases:
 *
 *   Seed     http://localhost:4101  support/testServer.ts: seeds known test accounts, cars and stations into the services'
 *                                   throwaway databases on the local test MongoDB (port 27018) and PostgreSQL (port 5433). Also a mail server on 4106
 *                                   that keeps the emailed codes for the tests.
 *   Auth     http://localhost:4105  the real auth service (auth-service/), built for production, on evspot_auth_e2e_test.
 *   User     http://localhost:4107  the real user service (user-service/) on evspot_user_e2e_test: accounts and cars.
 *   Notify   http://localhost:4108  the real notification service (notification-service/) on evspot_notification_e2e_test.
 *                                   It stores notices and sends the auth service's emails to the mail server.
 *   Stations http://localhost:4109  the real station service (station-service/) on evspot_station_e2e_test: stations, the
 *                                   map, directions and favorites.
 *   Booking  http://localhost:4110  the real booking service (booking-service/) on evspot_booking_e2e_test.
 *   Charging http://localhost:4111  the real charging service (charging-service/) on evspot_charging_e2e_test. It asks the
 *                                   booking service who is on a charger and gives it the energy measured.
 *   Wallet   http://localhost:4112  the real wallet service (wallet-service/) on evspot_wallet_e2e_test, with test top-ups on.
 *                                   The booking service takes and gives money through it.
 *   Payment  http://localhost:4113  the real payment service (payment-service/) on evspot_payment_e2e_test, with test payments on.
 *                                   Plan payments, the commission and the admin's dashboard are here.
 *   Plans    http://localhost:4114  the real subscription service (subscription-service/) on evspot_subscription_e2e_test.
 *                                   Owners' plans are here. The owner's plan is seeded in it.
 *   Chat     http://localhost:4115  the real chat service (chat-service/) on evspot_chat_e2e_test. It asks the booking service
 *                                   who the driver and the owner of a session are.
 *   Doubles  http://localhost:4103  agent-service/src/test/e2e_doubles.py: the agent's two outside systems replaced, a
 *            http://localhost:4104  transparent proxy to the user, station, booking and wallet services (it can lose or delay one
 *                                   booking answer), and a scripted model that speaks the Ollama API. No real model is used.
 *   Agent    http://localhost:4102  the real, unchanged agent service (agent-service/src/server.py) on its throwaway database
 *                                   evspot_agent_e2e_test, calling EV Spot through the proxy and the scripted model.
 *   Razorpay http://localhost:4117  support/razorpayServer.ts: a stand-in for the payment provider. The payment service opens its
 *                                   orders there. No real payment is made.
 *   Gateway  http://localhost:4116  the real API gateway (api-gateway/), built: every /api call of the browser goes through it.
 *   Web      http://localhost:5273  the real client (Next.js), built, which passes /api on to the gateway.
 *
 * Run: `npm test` here (needs the test MongoDB on 27018 and PostgreSQL on 5433, like the services' integration tests).
 */
const API_URL = "http://localhost:4101";
const AUTH_URL = "http://localhost:4105";
const USER_URL = "http://localhost:4107";
const NOTIFICATION_URL = "http://localhost:4108";
/** A throwaway RabbitMQ. Without one the notices go over HTTP, and never through the one in a service's own .env. */
const RABBITMQ_URL = process.env.RABBITMQ_TEST_URL ?? "";
const STATION_URL = "http://localhost:4109";
const BOOKING_URL = "http://localhost:4110";
const CHARGING_URL = "http://localhost:4111";
const WALLET_URL = "http://localhost:4112";
const PAYMENT_URL = "http://localhost:4113";
const SUBSCRIPTION_URL = "http://localhost:4114";
const CHAT_URL = "http://localhost:4115";
const AGENT_URL = "http://localhost:4102";
const GATEWAY_URL = "http://localhost:4116";
const RAZORPAY_URL = "http://localhost:4117";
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
      command: "npm run server",
      cwd: ".",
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
        // The same on every service here.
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
      // The real notification service, as it runs in production. Emails go to the test server's mail server on 4106.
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
        RABBITMQ_URL,
        INTERNAL_SERVICE_KEY: "",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "4106",
        SMTP_USER: "",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real user service, as it runs in production.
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
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        RABBITMQ_URL,
        INTERNAL_SERVICE_KEY: "",
        SYNC_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real station service, as it runs in production.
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
        SUBSCRIPTION_SERVICE_URL: SUBSCRIPTION_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        RABBITMQ_URL,
        INTERNAL_SERVICE_KEY: "",
        AGENT_SERVICE_KEY: "",
        SYNC_INTERVAL_MS: "1000",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      // The real booking service, as it runs in production.
      command: "npm run build && npx next start --port 4110",
      cwd: "../booking-service",
      url: `${BOOKING_URL}/ready`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/evspot_booking_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        STATION_SERVICE_URL: STATION_URL,
        LEGACY_DATA: "none",
        WALLET_SERVICE_URL: WALLET_URL,
        PAYMENT_SERVICE_URL: PAYMENT_URL,
        SUBSCRIPTION_SERVICE_URL: SUBSCRIPTION_URL,
        USER_SERVICE_URL: USER_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        RABBITMQ_URL,
        INTERNAL_SERVICE_KEY: "",
        AGENT_SERVICE_KEY: "",
        // No sweeps: each test drives the steps itself.
        SWEEP_INTERVAL_MS: "0",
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
        RABBITMQ_URL,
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
        DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/evspot_charging_e2e_test",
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
        DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/evspot_wallet_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        // There is no older database to import from.
        LEGACY_DATA: "none",
        INTERNAL_SERVICE_KEY: "",
        PAYMENTS_SIMULATED: "true",
        LOG_LEVEL: "warn",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
    {
      command: "node --experimental-strip-types support/razorpayServer.ts",
      port: 4117,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: "pipe",
    },
    {
      // The real payment service, as it runs in production, with test plan payments on, and wallets filled through Razorpay's stand-in.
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
        STATION_SERVICE_URL: STATION_URL,
        BOOKING_SERVICE_URL: BOOKING_URL,
        LEGACY_DATA: "none",
        RABBITMQ_URL,
        INTERNAL_SERVICE_KEY: "",
        PAYMENTS_SIMULATED: "true",
        RAZORPAY_API_URL: RAZORPAY_URL,
        ...RAZORPAY_TEST_KEYS,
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
        DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/evspot_subscription_e2e_test",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        USER_SERVICE_URL: USER_URL,
        PAYMENT_SERVICE_URL: PAYMENT_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        LEGACY_DATA: "none",
        RABBITMQ_URL,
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
      env: { E2E_USER_URL: USER_URL, E2E_STATION_URL: STATION_URL, E2E_BOOKING_URL: BOOKING_URL, E2E_WALLET_URL: WALLET_URL, E2E_DOUBLES_LOG: process.env.E2E_DOUBLES_LOG ?? "" },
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
        USER_SERVICE_URL: DOUBLES_URL,
        STATION_SERVICE_URL: DOUBLES_URL,
        AUTH_SERVICE_URL: AUTH_URL,
        BOOKING_SERVICE_URL: DOUBLES_URL,
        WALLET_SERVICE_URL: DOUBLES_URL,
        OLLAMA_URL: "http://localhost:4104",
        LOG_LEVEL: process.env.E2E_AGENT_LOG_LEVEL ?? "warn",
      },
    },
    {
      // The real API gateway, as it runs in production. Only it knows where the services are.
      command: "npm run build && node dist/server.js",
      cwd: "../api-gateway",
      url: `${GATEWAY_URL}/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
      env: {
        APP_ENV: "test",
        PORT: "4116",
        JWT_ACCESS_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
        AUTH_SERVICE_URL: AUTH_URL,
        USER_SERVICE_URL: USER_URL,
        NOTIFICATION_SERVICE_URL: NOTIFICATION_URL,
        STATION_SERVICE_URL: STATION_URL,
        BOOKING_SERVICE_URL: BOOKING_URL,
        CHARGING_SERVICE_URL: CHARGING_URL,
        WALLET_SERVICE_URL: WALLET_URL,
        PAYMENT_SERVICE_URL: PAYMENT_URL,
        SUBSCRIPTION_SERVICE_URL: SUBSCRIPTION_URL,
        CHAT_SERVICE_URL: CHAT_URL,
        AGENT_SERVICE_URL: AGENT_URL,
        // Every test comes from one address. The limits have tests of their own in api-gateway/.
        RATE_LIMIT_PER_MINUTE: "100000",
        RATE_LIMIT_SIGN_IN_PER_MINUTE: "100000",
        RATE_LIMIT_CHARGER_PER_MINUTE: "100000",
        LOG_LEVEL: "warn",
      },
    },
    {
      // The real web app, as it runs in production. Built in a folder of its own, so a development server that is running is left alone.
      command: "npx next build && npx next start --port 5273",
      cwd: "../client",
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 180_000,
      // Empty values switch off Google sign-in and Google map tiles, so no third-party script is loaded.
      env: {
        API_GATEWAY_URL: GATEWAY_URL,
        EVSPOT_NEXT_DIST_DIR: ".next-e2e",
        NEXT_PUBLIC_API_GATEWAY_URL: "",
        NEXT_PUBLIC_GOOGLE_CLIENT_ID: "",
        NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: "",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  ],
});
