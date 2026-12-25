/* Unit tests for the environment this service needs. */
import { afterEach, describe, expect, it, vi } from "vitest";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import databaseConfig from "../database/config/database.config";
import mailConfig from "../mail/config/mail.config";
import noticesConfig from "../notices/config/notices.config";
import appConfig from "./app.config";

const VARIABLES = ["APP_ENV", "NODE_ENV", "MONGODB_URI", "JWT_ACCESS_SECRET", "RABBITMQ_URL", "LOG_LEVEL", "USER_SERVICE_URL", "INTERNAL_SERVICE_KEY", "SMTP_HOST", "SMTP_PORT"];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return { app: appConfig(), auth: authConfig(), clients: clientsConfig() as ClientsConfig, database: databaseConfig(), mail: mailConfig(), notices: noticesConfig() };
}
afterEach(() => vi.unstubAllEnvs());

const secret = "s".repeat(32);
const PROD = { APP_ENV: "production", JWT_ACCESS_SECRET: secret, USER_SERVICE_URL: "http://user:4004/", INTERNAL_SERVICE_KEY: "k".repeat(32), SMTP_HOST: "smtp.example.test" };

describe("environment", () => {
  it("uses its own database, notification_db, and the local user service in development", () => {
    expect(load({ JWT_ACCESS_SECRET: secret })).toMatchObject({
      app: { environment: "development", port: 4005 },
      database: { url: "mongodb://127.0.0.1:27017/notification_db" },
      clients: { userServiceUrl: "http://localhost:4004" },
      mail: { host: undefined, port: 587 },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it.each(["USER_SERVICE_URL", "INTERNAL_SERVICE_KEY", "SMTP_HOST"])("production refuses to start without %s", (key) => {
    expect(load(PROD).clients.userServiceUrl).toBe("http://user:4004");
    expect(() => load({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses the public development key", () => {
    const { internalServiceKey } = load({ JWT_ACCESS_SECRET: secret }).clients;
    expect(() => load({ ...PROD, INTERNAL_SERVICE_KEY: internalServiceKey })).toThrow("public development key");
  });
});
