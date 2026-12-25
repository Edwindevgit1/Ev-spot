/* What the environment allows. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig } from "../agent/config/agent-config.type";
import agentConfig from "../agent/config/agent.config";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import noticesConfig from "../notices/config/notices.config";
import type { StationNoticesConfig } from "../station-notices/config/station-notices-config.type";
import stationNoticesConfig from "../station-notices/config/station-notices.config";
import type { AppConfig } from "./app-config.type";
import appConfig from "./app.config";

const OTHERS = ["USER_SERVICE_URL", "SUBSCRIPTION_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"];
const VARIABLES = ["APP_ENV", "NODE_ENV", "MONGODB_URI", "JWT_ACCESS_SECRET", "LOG_LEVEL", "RABBITMQ_URL", "SYNC_INTERVAL_MS", "OSRM_URL", "OSRM_WALKING_URL", "AGENT_SERVICE_KEY", ...OTHERS];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return {
    agent: agentConfig() as AgentConfig,
    app: appConfig() as AppConfig,
    auth: authConfig(),
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig() as DatabaseConfig,
    notices: noticesConfig() as NoticesConfig,
    stationNotices: stationNoticesConfig() as StationNoticesConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

const JWT = { JWT_ACCESS_SECRET: "a".repeat(32) };
const production = {
  ...JWT,
  APP_ENV: "production",
  USER_SERVICE_URL: "http://user:4004",
  SUBSCRIPTION_SERVICE_URL: "http://subscription:4011",
  NOTIFICATION_SERVICE_URL: "http://notification:4005/",
  INTERNAL_SERVICE_KEY: "k".repeat(40),
};

describe("station service environment", () => {
  it("needs only the token secret in development, and uses its own database", () => {
    const { app, clients, database } = load(JWT);
    expect(app.environment).toBe("development");
    expect(database.url).toBe("mongodb://127.0.0.1:27017/station_db");
    expect([clients.userServiceUrl, clients.subscriptionServiceUrl, clients.notificationServiceUrl]).toEqual(["http://localhost:4004", "http://localhost:4011", "http://localhost:4005"]);
    expect(clients.osrmWalkingUrl).toBe(clients.osrmUrl);
  });

  it("asks one routing server for both ways to travel, unless walking has its own", () => {
    expect(load({ ...JWT, OSRM_URL: "http://osrm:5000/" }).clients).toMatchObject({ osrmUrl: "http://osrm:5000", osrmWalkingUrl: "http://osrm:5000" });
    expect(load({ ...JWT, OSRM_WALKING_URL: "http://foot:5000" }).clients).toMatchObject({ osrmUrl: "https://router.project-osrm.org", osrmWalkingUrl: "http://foot:5000" });
  });

  it("refuses a missing or short token secret, without printing it", () => {
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
    expect(() => load({ JWT_ACCESS_SECRET: "short-secret" })).toThrow(/^(?!.*short-secret).*at least 32/);
  });

  it.each(OTHERS)("requires %s in production", (key) => {
    expect(load(production).clients.notificationServiceUrl).toBe("http://notification:4005");
    expect(() => load({ ...production, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("refuses the public development keys in production", () => {
    const development = load(JWT);
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: development.clients.internalServiceKey })).toThrow("public development key");
    expect(() => load({ ...production, AGENT_SERVICE_KEY: development.agent.serviceKey! })).toThrow("public development key");
  });

  it("knows no assistant in production until it is given the key", () => {
    expect(load(production).agent.serviceKey).toBeUndefined();
    expect(load({ ...production, AGENT_SERVICE_KEY: "g".repeat(32) }).agent.serviceKey).toBe("g".repeat(32));
    expect(() => load({ ...production, AGENT_SERVICE_KEY: "short" })).toThrow("at least 32");
  });

  it("sends undelivered notices again every 5 seconds, unless told otherwise", () => {
    expect(load(JWT).stationNotices.retryIntervalMs).toBe(5_000);
    expect(load({ ...JWT, SYNC_INTERVAL_MS: "0" }).stationNotices.retryIntervalMs).toBe(0);
  });
});
