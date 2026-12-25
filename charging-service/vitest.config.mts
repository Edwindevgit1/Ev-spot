import { defineConfig } from "vitest/config";

/**
 * Three kinds of tests, told apart by file name:
 *   *.spec.ts       unit: pure logic, beside the code. No database, fast.
 *   *.e2e-spec.ts   integration: the whole app over HTTP against a throwaway PostgreSQL (see test/utils/integration.ts).
 *   *.prod-spec.ts  builds the service and starts it with production settings. Run on its own (`npm run test:production`):
 *                   it writes to dist.
 */
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./test/utils/setup.ts"],
    projects: [
      { extends: true, test: { name: "unit", include: ["{src,test}/**/*.spec.ts"] } },
      { extends: true, test: { name: "production", include: ["test/**/*.prod-spec.ts"], testTimeout: 60_000 } },
      // Each file uses its own database, so files may run side by side. Tests inside a file run in order.
      { extends: true, test: { name: "integration", include: ["test/**/*.e2e-spec.ts"], testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
  },
});
