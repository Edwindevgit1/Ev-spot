import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const SECRET = "a-secret-that-is-at-least-32-characters";
const production = {
  APP_ENV: "production",
  JWT_ACCESS_SECRET: SECRET,
  USER_SERVICE_URL: "http://user:4004/",
  BOOKING_SERVICE_URL: "http://booking:4007",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  INTERNAL_SERVICE_KEY: "an-internal-key-of-at-least-32-characters",
};

describe("the environment", () => {
  it("has development defaults, with only the JWT secret required", () => {
    expect(parseEnv({ JWT_ACCESS_SECRET: SECRET })).toMatchObject({
      MONGODB_URI: "mongodb://127.0.0.1:27017/chat_db",
      USER_SERVICE_URL: "http://localhost:4004",
      BOOKING_SERVICE_URL: "http://localhost:4007",
      NOTIFICATION_SERVICE_URL: "http://localhost:4005",
      isProd: false,
    });
    expect(() => parseEnv({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it("requires every other service's address and a real key in production, and never repeats a value", () => {
    expect(parseEnv(production).USER_SERVICE_URL).toBe("http://user:4004");
    for (const key of ["USER_SERVICE_URL", "BOOKING_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"]) {
      expect(() => parseEnv({ ...production, [key]: "" })).toThrow(`${key} is required in production`);
    }
    expect(() => parseEnv({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("public development key");
    expect(() => parseEnv({ ...production, JWT_ACCESS_SECRET: "short-secret" })).not.toThrow(/short-secret/);
  });
});
