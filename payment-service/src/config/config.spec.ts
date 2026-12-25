/* What the environment allows: nothing pretends money moved unless PAYMENTS_SIMULATED=true, and production refuses it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import authConfig from "../auth/config/auth.config";
import clientsConfig from "../clients/config/clients.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import legacyConfig from "../legacy-import/config/legacy.config";
import noticesConfig from "../notices/config/notices.config";
import notificationsConfig from "../notifications/config/notifications.config";
import type { PaymentsConfig } from "../payments/config/payments-config.type";
import paymentsConfig, { DEV_PAYMENT_SECRET } from "../payments/config/payments.config";
import type { TopUpsConfig } from "../top-ups/config/top-ups-config.type";
import topUpsConfig from "../top-ups/config/top-ups.config";
import appConfig from "./app.config";

const OTHERS = ["USER_SERVICE_URL", "SUBSCRIPTION_SERVICE_URL", "WALLET_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "STATION_SERVICE_URL", "BOOKING_SERVICE_URL", "INTERNAL_SERVICE_KEY"];
const VARIABLES = [
  ...["APP_ENV", "NODE_ENV", "MONGODB_URI", "JWT_ACCESS_SECRET", "LOG_LEVEL", "RABBITMQ_URL", "LEGACY_DATA", "NOTIFICATION_RELAY_INTERVAL_MS", "SWEEP_INTERVAL_MS"],
  ...["PAYMENTS_SIMULATED", "PAYMENT_GATEWAY_SECRET", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "RAZORPAY_API_URL"],
  ...OTHERS,
];

/** Every config, read from these variables alone. */
function read(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  const all = { app: appConfig(), auth: authConfig(), clients: clientsConfig(), legacy: legacyConfig(), notices: noticesConfig(), notifications: notificationsConfig() };
  return { ...all, database: databaseConfig() as DatabaseConfig, payments: paymentsConfig() as PaymentsConfig, topUps: topUpsConfig() as TopUpsConfig };
}
afterEach(() => vi.unstubAllEnvs());

const load = (vars: Record<string, string>) => {
  const { simulated, gatewaySecret } = read({ JWT_ACCESS_SECRET: "config-test-secret-config-test-secret", ...vars }).payments;
  return { simulated, secret: gatewaySecret ?? null };
};
const production = {
  NODE_ENV: "production",
  USER_SERVICE_URL: "http://user:4004",
  SUBSCRIPTION_SERVICE_URL: "http://subscription:4011",
  WALLET_SERVICE_URL: "http://wallet:4009",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  STATION_SERVICE_URL: "http://station:4006",
  BOOKING_SERVICE_URL: "http://booking:4007",
  INTERNAL_SERVICE_KEY: "k".repeat(40),
};

describe("payment simulation configuration", () => {
  it("is off by default, with no built-in secret, even when NODE_ENV is unset", () => {
    const cases: Record<string, string>[] = [{}, { NODE_ENV: "development" }, { PAYMENTS_SIMULATED: "false" }, { PAYMENT_GATEWAY_SECRET: "" }, production];
    for (const vars of cases) expect(load(vars), JSON.stringify(vars)).toEqual({ simulated: false, secret: null });
  });

  it("is turned on only by PAYMENTS_SIMULATED=true", () => {
    expect(load({ PAYMENTS_SIMULATED: "true" })).toEqual({ simulated: true, secret: DEV_PAYMENT_SECRET });
    for (const value of ["1", "TRUE", "yes"]) expect(() => load({ PAYMENTS_SIMULATED: value }), value).toThrow();
  });

  it("stops the service from starting with simulation in production", () => {
    expect(() => load({ ...production, PAYMENTS_SIMULATED: "true" })).toThrow("PAYMENTS_SIMULATED cannot be true in production");
  });

  it("refuses the public development secret wherever simulation is off", () => {
    const cases: Record<string, string>[] = [{ PAYMENT_GATEWAY_SECRET: DEV_PAYMENT_SECRET }, { ...production, PAYMENT_GATEWAY_SECRET: DEV_PAYMENT_SECRET }];
    for (const vars of cases) expect(() => load(vars)).toThrow("public development secret");
    expect(load({ ...production, PAYMENT_GATEWAY_SECRET: "a-real-secret-of-our-own" })).toEqual({ simulated: false, secret: "a-real-secret-of-our-own" });
  });

  it("needs every other service's address in production, and never says a value", () => {
    for (const key of OTHERS) {
      expect(() => load({ ...production, [key]: "" }), key).toThrow(`${key} is required in production`);
    }
  });
});

describe("Razorpay configuration", () => {
  const parse = (vars: Record<string, string>) => read({ JWT_ACCESS_SECRET: "config-test-secret-config-test-secret", ...vars }).topUps;
  const test = { RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "key-secret" };
  const live = { ...test, RAZORPAY_KEY_ID: "rzp_live_abc" };

  it("is off until both keys are set, and then talks to Razorpay itself", () => {
    expect(parse({ RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "" }).razorpay).toBeUndefined();
    for (const key of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"]) expect(() => parse({ ...test, [key]: "" }), key).toThrow("must be set together");
    expect(parse(test)).toMatchObject({ razorpay: { keyId: "rzp_test_abc", keySecret: "key-secret" }, razorpayApiUrl: "https://api.razorpay.com" });
  });

  it("takes test keys only outside production, and live keys only in it", () => {
    expect(() => parse({ ...production, ...test })).toThrow("RAZORPAY_KEY_ID is a test key");
    expect(() => parse(live)).toThrow("RAZORPAY_KEY_ID is a live key");
    expect(() => parse({ APP_ENV: "test", ...live })).toThrow("RAZORPAY_KEY_ID is a live key");
    expect(parse({ ...production, ...live }).razorpay).toMatchObject({ keyId: "rzp_live_abc" });
  });

  it("sends the key secret nowhere else, and never says a value", () => {
    for (const vars of [{}, production]) expect(() => parse({ ...vars, RAZORPAY_API_URL: "http://127.0.0.1:1" })).toThrow("RAZORPAY_API_URL is only for tests");
    expect(parse({ APP_ENV: "test", RAZORPAY_API_URL: "http://127.0.0.1:1/" }).razorpayApiUrl).toBe("http://127.0.0.1:1");
    expect(() => parse({ RAZORPAY_KEY_ID: "my-secret-by-mistake", RAZORPAY_KEY_SECRET: "x" })).toThrow(/^(?!.*my-secret).*rzp_test_/);
  });
});

describe("the rest of the configuration", () => {
  const JWT = { JWT_ACCESS_SECRET: "config-test-secret-config-test-secret" };

  it("has its own database, and finishes what stopped half way every minute", () => {
    expect(read(JWT)).toMatchObject({
      database: { url: "mongodb://127.0.0.1:27017/payment_db" },
      payments: { sweepIntervalMs: 60_000 },
      notifications: { relayIntervalMs: 5_000 },
      legacy: { noLegacyData: false },
    });
    expect(read({ ...JWT, SWEEP_INTERVAL_MS: "0" }).payments.sweepIntervalMs).toBe(0);
    expect(() => read({ ...JWT, SWEEP_INTERVAL_MS: "soon" })).toThrow("SWEEP_INTERVAL_MS");
  });

  it("takes only one word for having no older database, and no public service key in production", () => {
    expect(read({ ...JWT, LEGACY_DATA: "none" }).legacy).toEqual({ noLegacyData: true });
    expect(() => read({ ...JWT, LEGACY_DATA: "no" })).toThrow('LEGACY_DATA can only be "none"');
    expect(() => read({ ...JWT, ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("INTERNAL_SERVICE_KEY is the public development key");
  });
});
