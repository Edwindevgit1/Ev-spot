/* Unit tests for the environment this service needs. */
import { afterEach, describe, expect, it, vi } from "vitest";
import authConfig from "../auth/config/auth.config";
import type { ChargingConfig } from "../charging/config/charging-config.type";
import chargingConfig from "../charging/config/charging.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import databaseConfig from "../database/config/database.config";
import type { AppConfig } from "./app-config.type";
import appConfig from "./app.config";

const VARIABLES = ["APP_ENV", "NODE_ENV", "DATABASE_URL", "JWT_ACCESS_SECRET", "LOG_LEVEL", "USER_SERVICE_URL", "BOOKING_SERVICE_URL", "INTERNAL_SERVICE_KEY", "REPORT_RETRY_INTERVAL_MS"];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return { app: appConfig() as AppConfig, auth: authConfig(), charging: chargingConfig() as ChargingConfig, clients: clientsConfig() as ClientsConfig, database: databaseConfig() };
}
afterEach(() => vi.unstubAllEnvs());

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
    expect(load({ JWT_ACCESS_SECRET: production.JWT_ACCESS_SECRET })).toMatchObject({
      app: { environment: "development", port: 4008 },
      database: { url: "postgresql://127.0.0.1:5432/charging_db" },
      clients: { userServiceUrl: "http://localhost:4004", bookingServiceUrl: "http://localhost:4007" },
      charging: { reportRetryIntervalMs: 5000 },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it("accepts a complete production setup", () => {
    expect(load(production)).toMatchObject({ app: { environment: "production" }, clients: { userServiceUrl: "http://user:4004" } });
  });

  it("refuses production without the services it depends on, or with the development key", () => {
    for (const name of ["USER_SERVICE_URL", "BOOKING_SERVICE_URL", "INTERNAL_SERVICE_KEY"]) expect(() => load({ ...production, [name]: "" })).toThrow(name);
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow(/development key/);
  });

  it("takes 0 to turn the timer off, and nothing that is not a time", () => {
    const { JWT_ACCESS_SECRET } = production;
    expect(load({ JWT_ACCESS_SECRET, REPORT_RETRY_INTERVAL_MS: "0" }).charging.reportRetryIntervalMs).toBe(0);
    for (const bad of ["-1", "1.5", "soon"]) expect(() => load({ JWT_ACCESS_SECRET, REPORT_RETRY_INTERVAL_MS: bad })).toThrow("REPORT_RETRY_INTERVAL_MS");
  });

  it("names a bad variable without repeating its value", () => {
    expect(() => load({ ...production, JWT_ACCESS_SECRET: "short-secret" })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => load({ ...production, JWT_ACCESS_SECRET: "short-secret" })).not.toThrow(/short-secret/);
  });
});
