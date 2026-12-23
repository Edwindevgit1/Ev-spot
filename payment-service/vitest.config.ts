import { defineConfig } from "vitest/config";

/**
 * Two kinds of tests, told apart by file name:
 *   *.unit.test.ts  pure logic. No database, fast.
 *   *.test.ts       integration: the real Next.js route files over HTTP against a throwaway MongoDB (see src/test/integration.ts).
 *   *.prod.test.ts  builds the service and starts it with production settings. Run on its own (`npm run test:production`):
 *                   a build takes a while and writes to .next.
 *
 * No "@/" import alias here: the booking service's and the server's tests load this folder to run beside theirs (see
 * src/test/paymentHarness.ts), and their own "@/" would capture it.
 */
export default defineConfig({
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
          // Each file uses its own database, so files may run side by side. Tests inside a file run in order.
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
