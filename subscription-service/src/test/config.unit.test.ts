/* What the environment allows. */
import { describe, expect, it } from "vitest";
import { parseEnv } from "../config/env";

const JWT = { JWT_ACCESS_SECRET: "config-test-secret-config-test-secret" };
const production = {
  ...JWT,
  NODE_ENV: "production",
  USER_SERVICE_URL: "http://user:4004",
  PAYMENT_SERVICE_URL: "http://payment:4010",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  SERVER_URL: "http://server:4001",
  INTERNAL_SERVICE_KEY: "k".repeat(40),
};

describe("configuration", () => {
  it("has its own database and the other services' local addresses in development", () => {
    expect(parseEnv(JWT)).toMatchObject({ MONGODB_URI: "mongodb://127.0.0.1:27017/subscription_db", PAYMENT_SERVICE_URL: "http://localhost:4010", isProd: false });
  });

  it("needs every other service's address in production, and never says a value", () => {
    expect(parseEnv(production)).toMatchObject({ isProd: true, PAYMENT_SERVICE_URL: "http://payment:4010" });
    for (const key of ["USER_SERVICE_URL", "PAYMENT_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "SERVER_URL", "INTERNAL_SERVICE_KEY"]) {
      expect(() => parseEnv({ ...production, [key]: "" }), key).toThrow(`${key} is required in production`);
    }
  });

  it("refuses the public development key in production, and a short secret anywhere", () => {
    expect(() => parseEnv({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("public development key");
    expect(() => parseEnv({ JWT_ACCESS_SECRET: "short" })).toThrow("at least 32");
  });
});
