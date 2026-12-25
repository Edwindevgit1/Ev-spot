/* What the environment allows. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountNoticesConfig } from "../account-notices/config/account-notices-config.type";
import accountNoticesConfig from "../account-notices/config/account-notices.config";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import noticesConfig from "../notices/config/notices.config";
import type { AppConfig } from "./app-config.type";
import appConfig from "./app.config";

const OTHERS = ["AUTH_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"];
const VARIABLES = ["APP_ENV", "NODE_ENV", "MONGODB_URI", "JWT_ACCESS_SECRET", "LOG_LEVEL", "RABBITMQ_URL", "SYNC_INTERVAL_MS", ...OTHERS];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return {
    accountNotices: accountNoticesConfig() as AccountNoticesConfig,
    app: appConfig() as AppConfig,
    auth: authConfig(),
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig() as DatabaseConfig,
    notices: noticesConfig() as NoticesConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

const JWT = { JWT_ACCESS_SECRET: "s".repeat(32) };
const production = { ...JWT, APP_ENV: "production", AUTH_SERVICE_URL: "http://auth:4003/", NOTIFICATION_SERVICE_URL: "http://notification:4005", INTERNAL_SERVICE_KEY: "k".repeat(32) };

describe("configuration", () => {
  it("uses its own database, user_db, and the local services in development", () => {
    expect(load(JWT)).toMatchObject({
      app: { environment: "development" },
      clients: { authServiceUrl: "http://localhost:4003", notificationServiceUrl: "http://localhost:4005" },
      database: { url: "mongodb://127.0.0.1:27017/user_db" },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it.each(OTHERS)("production refuses to start without %s", (key) => {
    expect(load(production).clients.authServiceUrl).toBe("http://auth:4003");
    expect(() => load({ ...production, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses the public development key, and is what NODE_ENV means when nothing says otherwise", () => {
    const { internalServiceKey } = load(JWT).clients;
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: internalServiceKey })).toThrow("public development key");
    expect(() => load({ NODE_ENV: "production", ...JWT })).toThrow("required in production");
  });

  it("sends undelivered notices again every 5 seconds, unless told otherwise, and takes only a RabbitMQ address for RabbitMQ", () => {
    expect(load(JWT)).toMatchObject({ accountNotices: { retryIntervalMs: 5_000 }, notices: { rabbitmqUrl: undefined } });
    expect(load({ ...JWT, SYNC_INTERVAL_MS: "0" }).accountNotices.retryIntervalMs).toBe(0);
    expect(() => load({ ...JWT, RABBITMQ_URL: "http://localhost:5672" })).toThrow("RABBITMQ_URL must be an amqp:// or amqps:// address");
  });
});
