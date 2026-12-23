import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Two kinds of tests, told apart by file name:
 *   *.unit.test.ts  pure logic. No database, fast.
 *   *.test.ts       integration: this service with the wallet, payment and subscription services beside it, over throwaway
 *                   MongoDB databases (see src/test/integration.ts). Needs their packages and the user and station services'
 *                   installed (`npm ci` in each).
 *   *.prod.test.ts  builds the service and starts it with production settings. Run on its own (`npm run test:production`):
 *                   a build takes a while and writes to .next.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.unit.test.ts"] } },
      { extends: true, test: { name: "production", include: ["src/**/*.prod.test.ts"], testTimeout: 60_000 } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.unit.test.ts", "src/**/*.prod.test.ts", "**/node_modules/**", ".next/**"],
          setupFiles: ["./src/test/setup.ts", "./src/test/core.setup.ts"],
          // Each file uses its own database, so files may run side by side. Tests inside a file run in order.
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
