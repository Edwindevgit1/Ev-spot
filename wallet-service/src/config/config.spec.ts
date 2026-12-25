/* Unit tests for the environment this service needs. */
import { afterEach, describe, expect, it, vi } from "vitest";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import databaseConfig from "../database/config/database.config";
import type { LegacyConfig } from "../legacy-import/config/legacy-config.type";
import legacyConfig from "../legacy-import/config/legacy.config";
import type { WalletsConfig } from "../wallets/config/wallets-config.type";
import walletsConfig from "../wallets/config/wallets.config";
import appConfig from "./app.config";

const VARIABLES = ["APP_ENV", "NODE_ENV", "DATABASE_URL", "JWT_ACCESS_SECRET", "LOG_LEVEL", "USER_SERVICE_URL", "INTERNAL_SERVICE_KEY", "LEGACY_DATA", "PAYMENTS_SIMULATED"];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return {
    app: appConfig(),
    auth: authConfig(),
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig(),
    legacy: legacyConfig() as LegacyConfig,
    wallets: walletsConfig() as WalletsConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

const secret = "s".repeat(32);
const PROD = { APP_ENV: "production", JWT_ACCESS_SECRET: secret, USER_SERVICE_URL: "http://user:4004/", INTERNAL_SERVICE_KEY: "k".repeat(32) };

describe("environment", () => {
  it("uses its own database, wallet_db, and the local user service in development, with test top-ups off", () => {
    expect(load({ JWT_ACCESS_SECRET: secret })).toMatchObject({
      app: { environment: "development", port: 4009 },
      database: { url: "postgresql://127.0.0.1:5432/wallet_db" },
      clients: { userServiceUrl: "http://localhost:4004" },
      legacy: { noLegacyData: false },
      wallets: { testTopUps: false },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it.each(["USER_SERVICE_URL", "INTERNAL_SERVICE_KEY"])("production refuses to start without %s", (key) => {
    expect(load(PROD).clients.userServiceUrl).toBe("http://user:4004");
    expect(() => load({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses the public development key, and pretend money", () => {
    const { internalServiceKey } = load({ JWT_ACCESS_SECRET: secret }).clients;
    expect(() => load({ ...PROD, INTERNAL_SERVICE_KEY: internalServiceKey })).toThrow("public development key");
    expect(() => load({ ...PROD, PAYMENTS_SIMULATED: "true" })).toThrow("PAYMENTS_SIMULATED cannot be true in production");
    expect(load({ JWT_ACCESS_SECRET: secret, PAYMENTS_SIMULATED: "true" }).wallets.testTopUps).toBe(true);
  });

  it('takes only "none" for LEGACY_DATA, so a typing error does not open the service', () => {
    expect(load({ JWT_ACCESS_SECRET: secret, LEGACY_DATA: "none" }).legacy.noLegacyData).toBe(true);
    expect(() => load({ JWT_ACCESS_SECRET: secret, LEGACY_DATA: "non" })).toThrow('LEGACY_DATA can only be "none"');
  });
});
