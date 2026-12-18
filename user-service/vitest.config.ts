import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Two kinds of tests, told apart by file name:
 *   *.unit.test.ts  pure logic. No database, fast.
 *   *.test.ts       integration: the real Next.js route files over HTTP against a throwaway MongoDB (see src/test/integration.ts).
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.unit.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.unit.test.ts", "**/node_modules/**", ".next/**"],
          // Each file uses its own database, so files may run side by side. Tests inside a file run in order.
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
