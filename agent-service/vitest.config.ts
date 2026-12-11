import { defineConfig } from "vitest/config";

/**
 * Same split as the EV Spot server:
 *   *.unit.test.ts  logic with fakes. No database, no network.
 *   *.test.ts       integration: the real Express app over HTTP, stub EV Spot and Ollama servers on local ports, and a
 *                   throwaway MongoDB database (mongodb://127.0.0.1:27018/evspot_agent_test by default).
 *   *.llm.test.ts   opt-in evaluation against the real installed model (npm run test:llm). Not run by npm test.
 */
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/test/**", "src/server.ts", "src/**/*.d.ts", "src/**/interfaces/**", "src/modules/agent/evaluation/**"],
      reporter: ["text-summary", "text", "html", "json-summary"],
      reportsDirectory: "coverage",
    },
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.unit.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.unit.test.ts", "src/**/*.llm.test.ts", "**/node_modules/**", "dist/**"],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        // Opt-in: the real installed model (npm run test:llm). Never part of npm test or CI.
        extends: true,
        test: { name: "llm", include: ["src/**/*.llm.test.ts"], testTimeout: 3_600_000, hookTimeout: 60_000 },
      },
    ],
  },
});
