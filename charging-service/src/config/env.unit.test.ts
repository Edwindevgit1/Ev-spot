import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const production = {
  APP_ENV: "production",
  DATABASE_URL: "mongodb://db.internal:27017/charging_db",
  JWT_ACCESS_SECRET: "a-secret-that-is-at-least-32-characters",
  USER_SERVICE_URL: "http://user:4004/",
  BOOKING_SERVICE_URL: "http://booking:4007",
  INTERNAL_SERVICE_KEY: "an-internal-key-of-at-least-32-characters",
};

describe("the charging service's settings", () => {
  it("has development defaults for everything but the token secret", () => {
    const env = parseEnv({ JWT_ACCESS_SECRET: production.JWT_ACCESS_SECRET });
    expect(env).toMatchObject({ APP_ENV: "development", DATABASE_URL: "postgresql://127.0.0.1:5432/charging_db", BOOKING_SERVICE_URL: "http://localhost:4007", REPORT_RETRY_INTERVAL_MS: 5000 });
  });

  it("accepts a complete production setup", () => {
    expect(parseEnv(production)).toMatchObject({ isProd: true, USER_SERVICE_URL: "http://user:4004" });
  });

  it("refuses production without the services it depends on, or with the development key", () => {
    for (const name of ["USER_SERVICE_URL", "BOOKING_SERVICE_URL", "INTERNAL_SERVICE_KEY"]) expect(() => parseEnv({ ...production, [name]: "" })).toThrow(name);
    expect(() => parseEnv({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow(/development key/);
  });

  it("names a bad variable without repeating its value", () => {
    expect(() => parseEnv({ ...production, JWT_ACCESS_SECRET: "short-secret" })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => parseEnv({ ...production, JWT_ACCESS_SECRET: "short-secret" })).not.toThrow(/short-secret/);
  });
});
