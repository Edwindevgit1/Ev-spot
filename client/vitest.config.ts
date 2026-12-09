import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Client unit tests: pure logic (validation, slots, map maths) and small components (route guards) in a fake browser
 * (jsdom). No server is needed. Full user journeys in a real browser are the Playwright tests in ../e2e.
 *
 *   npm test               run once
 *   npm run test:watch     re-run on save
 *   npm run test:coverage  with a coverage report in coverage/
 */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/main.tsx", "src/**/*.d.ts", "src/types/**"],
      reporter: ["text-summary", "html", "json-summary"],
    },
  },
});
