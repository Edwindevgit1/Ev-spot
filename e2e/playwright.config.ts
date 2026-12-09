import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for EV Spot. Playwright starts two servers of its own, on their own ports, so the tests never touch
 * the development servers or the development database:
 *
 *   API  http://localhost:4101  server/src/test/e2eServer.ts: the real app on the throwaway MongoDB database
 *                               evspot_e2e_test (local port 27018), seeded with test accounts. Emails stay in memory.
 *   Web  http://localhost:5273  the real client (Vite), with /api proxied to the API above.
 *
 * Run: `npm test` here (needs the test MongoDB on 27018, like the server's integration tests).
 */
const API_URL = "http://localhost:4101";
const WEB_URL = "http://localhost:5273";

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
      // --bypass-lock: Vite refuses a second dev server for one project by default. This one has its own port, API
      // and cache directory, so it does not get in the way of a development server that is already running.
      command: "npx vite --port 5273 --strictPort --bypass-lock",
      cwd: "../client",
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      // Empty values switch off Google sign-in and Google map tiles, so no third-party script is loaded.
      env: { EVSPOT_API_URL: API_URL, EVSPOT_VITE_CACHE_DIR: "node_modules/.vite-e2e", VITE_GOOGLE_CLIENT_ID: "", VITE_GOOGLE_MAPS_API_KEY: "" },
    },
  ],
});
