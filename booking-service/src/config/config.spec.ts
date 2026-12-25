import { afterEach, describe, expect, it, vi } from "vitest";
import agentConfig from "../agent/config/agent.config";
import type { AgentConfig } from "../agent/config/agent-config.type";
import authConfig from "../auth/config/auth.config";
import clientsConfig from "../clients/config/clients.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import databaseConfig from "../database/config/database.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import legacyConfig from "../legacy-import/config/legacy.config";
import type { LegacyConfig } from "../legacy-import/config/legacy-config.type";
import noticesConfig from "../notices/config/notices.config";
import notificationsConfig from "../notifications/config/notifications.config";
import type { NotificationsConfig } from "../notifications/config/notifications-config.type";
import sweepsConfig from "../sweeps/config/sweeps.config";
import type { SweepsConfig } from "../sweeps/config/sweeps-config.type";
import appConfig from "./app.config";
import type { AppConfig } from "./app-config.type";

const SECRET = "s".repeat(32);
const ADDRESSES = ["STATION_SERVICE_URL", "WALLET_SERVICE_URL", "PAYMENT_SERVICE_URL", "SUBSCRIPTION_SERVICE_URL", "USER_SERVICE_URL", "NOTIFICATION_SERVICE_URL"];
const VARIABLES = [
  ...["APP_ENV", "NODE_ENV", "PORT", "DATABASE_URL", "JWT_ACCESS_SECRET", "LOG_LEVEL", "RABBITMQ_URL", "LEGACY_DATA", "NOTIFICATION_RELAY_INTERVAL_MS", "SWEEP_INTERVAL_MS"],
  ...["AGENT_SERVICE_KEY", "INTERNAL_SERVICE_KEY", ...ADDRESSES],
];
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

/** Every config, read from these variables alone. */
function read(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  authConfig();
  noticesConfig();
  return {
    agent: agentConfig() as AgentConfig,
    app: appConfig() as AppConfig,
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig() as DatabaseConfig,
    legacy: legacyConfig() as LegacyConfig,
    notifications: notificationsConfig() as NotificationsConfig,
    sweeps: sweepsConfig() as SweepsConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

describe("the settings", () => {
  it("fill in local addresses, its own database and development keys", () => {
    const { agent, app, clients, database, sweeps } = read({ JWT_ACCESS_SECRET: SECRET });
    expect(app).toMatchObject({ environment: "development", port: 4007 });
    expect(database.url).toBe("postgresql://127.0.0.1:5432/booking_db");
    expect(clients).toMatchObject({
      stationServiceUrl: "http://localhost:4006",
      walletServiceUrl: "http://localhost:4009",
      paymentServiceUrl: "http://localhost:4010",
      subscriptionServiceUrl: "http://localhost:4011",
      userServiceUrl: "http://localhost:4004",
      notificationServiceUrl: "http://localhost:4005",
    });
    expect(sweeps.intervalMs).toBe(60_000);
    expect(agent.serviceKey).toBeTruthy();
  });

  it("require the other services' addresses and a real internal key in production, and have no built-in agent key", () => {
    const bare = () => read({ APP_ENV: "production", JWT_ACCESS_SECRET: SECRET });
    for (const name of [...ADDRESSES, "INTERNAL_SERVICE_KEY"]) expect(bare, name).toThrow(name);
    const env = read(production);
    expect(env.clients.stationServiceUrl).toBe("http://station:4006");
    expect(env.legacy.noLegacyData).toBe(false);
    expect(read({ ...production, LEGACY_DATA: "none" }).legacy.noLegacyData).toBe(true);
    expect(() => read({ ...production, LEGACY_DATA: "yes" })).toThrow('LEGACY_DATA can only be "none"');
    expect(env.agent.serviceKey).toBeUndefined();
    const development = read({ JWT_ACCESS_SECRET: SECRET });
    expect(() => read({ ...production, INTERNAL_SERVICE_KEY: development.clients.internalServiceKey })).toThrow(/development key/);
    expect(() => read({ ...production, AGENT_SERVICE_KEY: development.agent.serviceKey! })).toThrow(/development key/);
  });

  it("name what is wrong without repeating the value", () => {
    expect(() => read({ JWT_ACCESS_SECRET: "too-short-secret" })).toThrow(/at least 32 characters/);
    expect(() => read({ JWT_ACCESS_SECRET: "too-short-secret" })).not.toThrow(/too-short-secret/);
  });
});
