import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const BASE = { JWT_ACCESS_SECRET: "a".repeat(32) };
const PROD = {
  ...BASE,
  APP_ENV: "production",
  USER_SERVICE_URL: "http://user:4004",
  SUBSCRIPTION_SERVICE_URL: "http://subscription:4011",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  INTERNAL_SERVICE_KEY: "k".repeat(40),
};

describe("station service environment", () => {
  it("needs only the token secret in development, and uses its own database", () => {
    const env = parseEnv(BASE);
    expect(env.MONGODB_URI).toBe("mongodb://127.0.0.1:27017/station_db");
    expect([env.USER_SERVICE_URL, env.SUBSCRIPTION_SERVICE_URL, env.NOTIFICATION_SERVICE_URL]).toEqual(["http://localhost:4004", "http://localhost:4011", "http://localhost:4005"]);
    expect(env.OSRM_WALKING_URL).toBe(env.OSRM_URL);
  });

  it("refuses a missing or short token secret, without printing it", () => {
    expect(() => parseEnv({})).toThrow("JWT_ACCESS_SECRET is required");
    expect(() => parseEnv({ JWT_ACCESS_SECRET: "short-secret" })).toThrow(/^(?!.*short-secret).*at least 32/);
  });

  it.each(["USER_SERVICE_URL", "SUBSCRIPTION_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"])("requires %s in production", (key) => {
    expect(() => parseEnv({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("refuses the public development key in production", () => {
    expect(() => parseEnv({ ...PROD, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("public development key");
    expect(parseEnv(PROD).isProd).toBe(true);
  });
});
