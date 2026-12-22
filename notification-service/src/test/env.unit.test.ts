/* Unit tests for the environment this service needs. */
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const secret = "s".repeat(32);
const PROD = { APP_ENV: "production", JWT_ACCESS_SECRET: secret, USER_SERVICE_URL: "http://user:4004/", INTERNAL_SERVICE_KEY: "k".repeat(32), SMTP_HOST: "smtp.example.test" };

describe("environment", () => {
  it("uses its own database, notification_db, and the local user service in development", () => {
    expect(parseEnv({ JWT_ACCESS_SECRET: secret })).toMatchObject({ MONGODB_URI: "mongodb://127.0.0.1:27017/notification_db", USER_SERVICE_URL: "http://localhost:4004", isProd: false });
    expect(() => parseEnv({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it.each(["USER_SERVICE_URL", "INTERNAL_SERVICE_KEY", "SMTP_HOST"])("production refuses to start without %s", (key) => {
    expect(parseEnv(PROD).USER_SERVICE_URL).toBe("http://user:4004");
    expect(() => parseEnv({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses the public development key", () => {
    const { INTERNAL_SERVICE_KEY } = parseEnv({ JWT_ACCESS_SECRET: secret });
    expect(() => parseEnv({ ...PROD, INTERNAL_SERVICE_KEY })).toThrow("public development key");
  });
});
