import { defineConfig } from "vitest/config";

/**
 * Told apart by file name, as in the services:
 *   *.unit.test.ts  pure logic.
 *   *.test.ts       integration: the gateway over real HTTP, in front of stand-in services started by the test.
 *   *.prod.test.ts  builds it and runs the build as a process: start-up, signals and shutdown. Run on its own
 *                   (`npm run test:production`), as it writes to dist/.
 */
export default defineConfig({
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.unit.test.ts"] } },
      { extends: true, test: { name: "production", include: ["src/**/*.prod.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 } },
      { extends: true, test: { name: "integration", include: ["src/**/*.test.ts"], exclude: ["src/**/*.unit.test.ts", "src/**/*.prod.test.ts", "**/node_modules/**"] } },
    ],
  },
});
