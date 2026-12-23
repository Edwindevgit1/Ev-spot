// ESLint for the whole repository (client/, api-gateway/, auth-service/, user-service/, notification-service/, station-service/, booking-service/, charging-service/, wallet-service/, payment-service/, subscription-service/, chat-service/, e2e/; agent-service/ is Python, linted by ruff). One config, run from the repo root: `npm run lint`.
//
// Parsing is syntax-only (no type information), which keeps linting fast and independent of the apps' own TypeScript:
// type errors are the job of `tsc` (`npm run typecheck`), style is the job of Prettier. ESLint looks for bugs and
// bad patterns: unused code, unsafe comparisons, broken React hook rules.
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // Generated output and dependencies are never linted.
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/blob-report/**",
      "**/.vite/**",
      "**/.venv/**",
      "**/.next/**",
      "**/.next-*/**",
      "**/next-env.d.ts",
      "client/public/**",
    ],
  },

  // Every JS/TS file: ESLint's recommended rules, then typescript-eslint's.
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Unused variables, parameters and imports. A leading underscore marks "intentionally unused".
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true }],
      // Problematic patterns.
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      "prefer-const": "error",
      "no-throw-literal": "error",
      "no-implicit-coercion": ["error", { allow: ["!!"] }],
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": "allow-with-description", "ts-ignore": true, "ts-nocheck": true }],
    },
  },

  // The gateway and the services: Node. Logging goes through the Logger, so a stray console call is flagged (scripts and the E2E harness may print).
  {
    files: [
      "api-gateway/**/*.ts",
      "auth-service/**/*.ts",
      "user-service/**/*.ts",
      "notification-service/**/*.ts",
      "station-service/**/*.ts",
      "booking-service/**/*.ts",
      "charging-service/**/*.ts",
      "wallet-service/**/*.ts",
      "payment-service/**/*.ts",
      "subscription-service/**/*.ts",
      "chat-service/**/*.ts",
    ],
    languageOptions: { globals: globals.node },
    rules: { "no-console": "warn" },
  },
  {
    files: [
      "auth-service/src/services/email/console.mailer.ts",
      "auth-service/src/instrumentation.node.ts",
      "auth-service/scripts/**",
      "user-service/src/instrumentation.node.ts",
      "user-service/scripts/**",
      "user-service/src/scripts/**",
      "notification-service/src/instrumentation.node.ts",
      "station-service/src/instrumentation.node.ts",
      "station-service/src/scripts/**",
      "booking-service/src/instrumentation.node.ts",
      "booking-service/src/scripts/**",
      "charging-service/src/instrumentation.node.ts",
      "charging-service/src/scripts/**",
      "wallet-service/src/instrumentation.node.ts",
      "wallet-service/src/scripts/**",
      "payment-service/src/instrumentation.node.ts",
      "payment-service/src/scripts/**",
      "subscription-service/src/instrumentation.node.ts",
      "subscription-service/src/scripts/**",
      "chat-service/src/instrumentation.node.ts",
      "notification-service/src/services/email/console.mailer.ts",
    ],
    rules: { "no-console": "off" },
  },

  // Client: browser + React.
  {
    files: ["client/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      // Carried over from the existing oxlint config (client/.oxlintrc.json).
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // What oxlint also reported (Date.now() during render, setState inside effects). Warnings: they are advice, not breakage.
      "react-hooks/purity": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  // Next.js reads named exports beside the component of a page or layout (metadata, dynamic).
  { files: ["client/src/app/**/*.tsx"], rules: { "react-refresh/only-export-components": "off" } },
  // Config files that run in Node.
  {
    files: ["client/next.config.ts", "client/postcss.config.mjs", "client/vitest.config.ts", "deploy/**/*.mjs", "e2e/**/*.ts", "eslint.config.js"],
    languageOptions: { globals: globals.node },
  },

  // Tests: mocks and HTTP bodies are loosely typed on purpose, and Playwright's `use` callback is not a React hook.
  {
    files: ["**/*.test.{ts,tsx}", "**/*.spec.ts", "e2e/**/*.ts", "**/test/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off", "react-hooks/rules-of-hooks": "off", "no-console": "off" },
  },

  // Last: turns off every ESLint rule that Prettier already decides, so the two tools never fight.
  prettier,
);
