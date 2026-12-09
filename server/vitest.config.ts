import { defineConfig } from "vitest/config";

/**
 * Two kinds of server tests, told apart by file name:
 *   *.unit.test.ts  pure logic and services with mocked repositories. No database, fast.
 *   *.test.ts       integration: the real Express app over HTTP against a throwaway MongoDB (see src/test/setup.ts).
 *
 *   npm test                  both
 *   npm run test:unit         unit only
 *   npm run test:integration  integration only (needs the test MongoDB)
 *   npm run test:coverage     both, with a coverage report in coverage/
 */
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.test.ts",
        "src/test/**",
        // Entry points and one-off scripts are not business logic.
        "src/server.ts",
        "src/scripts/**",
        // Type-only files have no runtime code to cover.
        "src/**/*.d.ts",
        "src/**/interfaces/**",
        "src/**/dtos/**",
      ],
      reporter: ["text-summary", "text", "html", "json-summary"],
      reportsDirectory: "coverage",
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.unit.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.unit.test.ts", "**/node_modules/**", "dist/**"],
          // Each file uses its own database, so files may run side by side. Tests inside a file run in order.
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
