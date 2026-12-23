import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const SECRET = "s".repeat(32);
const production = {
  APP_ENV: "production",
  JWT_ACCESS_SECRET: SECRET,
  STATION_SERVICE_URL: "http://station:4006/",
  WALLET_SERVICE_URL: "http://wallet:4009",
  PAYMENT_SERVICE_URL: "http://payment:4010",
  SUBSCRIPTION_SERVICE_URL: "http://subscription:4011",
  USER_SERVICE_URL: "http://user:4004",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  INTERNAL_SERVICE_KEY: "k".repeat(32),
};

describe("parseEnv", () => {
  it("fills in local addresses, its own database and development keys", () => {
    const env = parseEnv({ JWT_ACCESS_SECRET: SECRET });
    expect(env).toMatchObject({
      APP_ENV: "development",
      DATABASE_URL: "postgresql://127.0.0.1:5432/booking_db",
      STATION_SERVICE_URL: "http://localhost:4006",
      PAYMENT_SERVICE_URL: "http://localhost:4010",
      SUBSCRIPTION_SERVICE_URL: "http://localhost:4011",
      USER_SERVICE_URL: "http://localhost:4004",
      NOTIFICATION_SERVICE_URL: "http://localhost:4005",
      SWEEP_INTERVAL_MS: 60_000,
    });
    expect(env.AGENT_SERVICE_KEY).toBeTruthy();
  });

  it("requires the other services' addresses and a real internal key in production, and has no built-in agent key", () => {
    expect(() => parseEnv({ APP_ENV: "production", JWT_ACCESS_SECRET: SECRET })).toThrow(
      /STATION_SERVICE_URL.*WALLET_SERVICE_URL.*PAYMENT_SERVICE_URL.*SUBSCRIPTION_SERVICE_URL.*USER_SERVICE_URL.*NOTIFICATION_SERVICE_URL.*INTERNAL_SERVICE_KEY/,
    );
    const env = parseEnv(production);
    expect(env.STATION_SERVICE_URL).toBe("http://station:4006");
    expect(env.LEGACY_DATA).toBeUndefined();
    expect(parseEnv({ ...production, LEGACY_DATA: "none" }).LEGACY_DATA).toBe("none");
    expect(() => parseEnv({ ...production, LEGACY_DATA: "yes" })).toThrow('LEGACY_DATA can only be "none"');
    expect(env.AGENT_SERVICE_KEY).toBeUndefined();
    const development = parseEnv({ JWT_ACCESS_SECRET: SECRET });
    expect(() => parseEnv({ ...production, INTERNAL_SERVICE_KEY: development.INTERNAL_SERVICE_KEY })).toThrow(/development key/);
    expect(() => parseEnv({ ...production, AGENT_SERVICE_KEY: development.AGENT_SERVICE_KEY })).toThrow(/development key/);
  });

  it("names what is wrong without repeating the value", () => {
    expect(() => parseEnv({ JWT_ACCESS_SECRET: "too-short-secret" })).toThrow(/at least 32 characters/);
    expect(() => parseEnv({ JWT_ACCESS_SECRET: "too-short-secret" })).not.toThrow(/too-short-secret/);
  });
});
