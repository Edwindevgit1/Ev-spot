import { defineConfig, devices } from "@playwright/test";
import "./support/testDay";

/**
 * End-to-end tests for EV Spot. Playwright starts its own servers, on their own ports, so the tests never touch the
 * development servers or the development databases:
 *
 *   API      http://localhost:4101  server/src/test/e2eServer.ts: the real app on the throwaway MongoDB database
 *                                   evspot_e2e_test (local port 27018), seeded with test accounts. Emails stay in memory.
 *   Doubles  http://localhost:4103  agent-service/src/test/e2e_doubles.py: the agent's two outside systems replaced, a
 *            http://localhost:4104  transparent proxy to the API above (it can lose or delay one booking answer) and a
 *                                   scripted model that speaks the Ollama API. No real language model is used.
 *   Agent    http://localhost:4102  the real, unchanged agent service (agent-service/src/server.py) on its throwaway database
 *                                   evspot_agent_e2e_test, calling EV Spot through the proxy and the scripted model.
 *   Web      http://localhost:5273  the real client (Vite), with /api proxied to the API and /api/agent to the agent.
 *
 * Run: `npm test` here (needs the test MongoDB on 27018, like the server's integration tests).
 */
const API_URL = "http://localhost:4101";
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
      command: `${AGENT_PYTHON} -m src.test.e2e_doubles`,
      cwd: "../agent-service",
      url: `${DOUBLES_URL}/__doubles/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_API_URL: API_URL, E2E_DOUBLES_LOG: process.env.E2E_DOUBLES_LOG ?? "" },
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
      env: { EVSPOT_API_URL: API_URL, EVSPOT_AGENT_URL: AGENT_URL, EVSPOT_VITE_CACHE_DIR: "node_modules/.vite-e2e", VITE_GOOGLE_CLIENT_ID: "", VITE_GOOGLE_MAPS_API_KEY: "" },
    },
  ],
});
