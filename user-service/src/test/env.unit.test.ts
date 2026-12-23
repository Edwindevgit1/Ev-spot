/* Unit tests for the environment this service needs. */
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const secret = "s".repeat(32);
const PROD = { APP_ENV: "production", JWT_ACCESS_SECRET: secret, AUTH_SERVICE_URL: "http://auth:4003/", NOTIFICATION_SERVICE_URL: "http://notification:4005", INTERNAL_SERVICE_KEY: "k".repeat(32) };

describe("environment", () => {
  it("uses its own database, user_db, and the local services in development", () => {
    expect(parseEnv({ JWT_ACCESS_SECRET: secret })).toMatchObject({
      MONGODB_URI: "mongodb://127.0.0.1:27017/user_db",
      AUTH_SERVICE_URL: "http://localhost:4003",
      NOTIFICATION_SERVICE_URL: "http://localhost:4005",
      isProd: false,
    });
    expect(() => parseEnv({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it.each(["AUTH_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"])("production refuses to start without %s", (key) => {
    expect(parseEnv(PROD).AUTH_SERVICE_URL).toBe("http://auth:4003");
    expect(() => parseEnv({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses the public development key, and is what next start means when nothing says otherwise", () => {
    const { INTERNAL_SERVICE_KEY } = parseEnv({ JWT_ACCESS_SECRET: secret });
    expect(() => parseEnv({ ...PROD, INTERNAL_SERVICE_KEY })).toThrow("public development key");
    expect(() => parseEnv({ NODE_ENV: "production", JWT_ACCESS_SECRET: secret })).toThrow("required in production");
  });
});
