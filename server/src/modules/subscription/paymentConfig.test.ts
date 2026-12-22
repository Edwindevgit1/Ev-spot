/*
 * What the environment allows: nothing pretends money moved unless PAYMENTS_SIMULATED=true, and production refuses it.
 * Each case loads the real config in its own process, without server/.env.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SERVER_DIR = fileURLToPath(new URL("../../..", import.meta.url));
const DEV_SECRET = "evspot-development-payment-secret";

function load(vars: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, DOTENV_CONFIG_PATH: "/dev/null", JWT_ACCESS_SECRET: "config-test-secret-config-test-secret", ...vars };
  const code = 'import("./src/shared/config/env.ts").then(({env}) => console.log(JSON.stringify({ simulated: env.paymentsSimulated, secret: env.paymentSecret ?? null })))';
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: SERVER_DIR, env, encoding: "utf8" });
  return { ok: run.status === 0, errors: run.stderr, result: run.status === 0 ? (JSON.parse(run.stdout) as { simulated: boolean; secret: string | null }) : null };
}
const production = { NODE_ENV: "production", NOTIFICATION_SERVICE_URL: "http://notification:4005", WALLET_SERVICE_URL: "http://wallet:4009", INTERNAL_SERVICE_KEY: "k".repeat(40) };

describe("payment simulation configuration", { timeout: 60_000 }, () => {
  it("is off by default, with no built-in secret, even when NODE_ENV is unset", () => {
    const cases: Record<string, string>[] = [{}, { NODE_ENV: "development" }, { PAYMENTS_SIMULATED: "false" }, production];
    for (const vars of cases) {
      expect(load(vars).result, JSON.stringify(vars)).toEqual({ simulated: false, secret: null });
    }
  });

  it("is turned on only by PAYMENTS_SIMULATED=true", () => {
    expect(load({ PAYMENTS_SIMULATED: "true" }).result).toEqual({ simulated: true, secret: DEV_SECRET });
    for (const value of ["1", "TRUE", "yes"]) expect(load({ PAYMENTS_SIMULATED: value }).ok, value).toBe(false);
  });

  it("stops the server from starting with simulation in production", () => {
    const run = load({ ...production, PAYMENTS_SIMULATED: "true" });
    expect(run.ok).toBe(false);
    expect(run.errors).toContain("PAYMENTS_SIMULATED cannot be true in production");
  });

  it("refuses the public development secret wherever simulation is off", () => {
    const cases: Record<string, string>[] = [{ PAYMENT_GATEWAY_SECRET: DEV_SECRET }, { ...production, PAYMENT_GATEWAY_SECRET: DEV_SECRET }];
    for (const vars of cases) expect(load(vars).ok).toBe(false);
    expect(load({ ...production, PAYMENT_GATEWAY_SECRET: "a-real-secret-of-our-own" }).result).toEqual({ simulated: false, secret: "a-real-secret-of-our-own" });
  });
});
