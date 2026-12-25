/* What the environment allows. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "./app-config.type";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import type { LegacyConfig } from "../legacy-import/config/legacy-config.type";
import legacyConfig from "../legacy-import/config/legacy.config";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import noticesConfig from "../notices/config/notices.config";
import type { NotificationsConfig } from "../notifications/config/notifications-config.type";
import notificationsConfig from "../notifications/config/notifications.config";
import appConfig from "./app.config";

const OTHERS = ["USER_SERVICE_URL", "PAYMENT_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"];
const VARIABLES = ["APP_ENV", "NODE_ENV", "DATABASE_URL", "JWT_ACCESS_SECRET", "LOG_LEVEL", "RABBITMQ_URL", "LEGACY_DATA", "NOTIFICATION_RELAY_INTERVAL_MS", ...OTHERS];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return {
    app: appConfig() as AppConfig,
    auth: authConfig(),
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig() as DatabaseConfig,
    legacy: legacyConfig() as LegacyConfig,
    notices: noticesConfig() as NoticesConfig,
    notifications: notificationsConfig() as NotificationsConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

const JWT = { JWT_ACCESS_SECRET: "config-test-secret-config-test-secret" };
const production = {
  ...JWT,
  NODE_ENV: "production",
  USER_SERVICE_URL: "http://user:4004",
  PAYMENT_SERVICE_URL: "http://payment:4010",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  INTERNAL_SERVICE_KEY: "k".repeat(40),
};

describe("configuration", () => {
  it("has its own database and the other services' local addresses in development", () => {
    const { app, clients, database } = load(JWT);
    expect({ url: database.url, payments: clients.paymentServiceUrl, environment: app.environment }).toEqual({
      url: "postgresql://127.0.0.1:5432/subscription_db",
      payments: "http://localhost:4010",
      environment: "development",
    });
  });

  it("needs every other service's address in production, and never says a value", () => {
    expect(load(production)).toMatchObject({ app: { environment: "production" }, clients: { paymentServiceUrl: "http://payment:4010" } });
    for (const key of OTHERS) {
      expect(() => load({ ...production, [key]: "" }), key).toThrow(`${key} is required in production`);
    }
  });

  it("refuses the public development key in production, and a short secret anywhere", () => {
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("public development key");
    expect(() => load({ JWT_ACCESS_SECRET: "short" })).toThrow("at least 32");
  });

  it("sends undelivered notices again every 5 seconds, unless told otherwise, and takes only a RabbitMQ address for RabbitMQ", () => {
    expect(load(JWT)).toMatchObject({ notifications: { relayIntervalMs: 5_000 }, notices: { rabbitmqUrl: undefined }, legacy: { noLegacyData: false } });
    expect(load({ ...JWT, NOTIFICATION_RELAY_INTERVAL_MS: "0" }).notifications.relayIntervalMs).toBe(0);
    expect(() => load({ ...JWT, RABBITMQ_URL: "http://localhost:5672" })).toThrow("RABBITMQ_URL must be an amqp:// or amqps:// address");
  });
});
