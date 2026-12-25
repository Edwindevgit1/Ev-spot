/* What the environment allows. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthConfig } from "../auth/config/auth-config.type";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import databaseConfig from "../database/config/database.config";
import type { MailerConfig } from "../mailer/config/mailer-config.type";
import mailerConfig from "../mailer/config/mailer.config";
import type { AppConfig } from "./app-config.type";
import appConfig from "./app.config";

const OTHERS = ["NOTIFICATION_SERVICE_URL", "USER_SERVICE_URL", "INTERNAL_SERVICE_KEY"];
const VARIABLES = ["APP_ENV", "NODE_ENV", "MONGODB_URI", "JWT_ACCESS_SECRET", "ACCESS_TTL_MIN", "REFRESH_TTL_DAYS", "BCRYPT_SALT_ROUNDS", "GOOGLE_CLIENT_ID", "MAILER", "LOG_LEVEL", ...OTHERS];

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of VARIABLES) vi.stubEnv(name, source[name] ?? "");
  return {
    app: appConfig() as AppConfig,
    auth: authConfig() as AuthConfig,
    clients: clientsConfig() as ClientsConfig,
    database: databaseConfig() as DatabaseConfig,
    mailer: mailerConfig() as MailerConfig,
  };
}
afterEach(() => vi.unstubAllEnvs());

const JWT = { JWT_ACCESS_SECRET: "s".repeat(32) };
const production = { ...JWT, APP_ENV: "production", NOTIFICATION_SERVICE_URL: "http://notification:4005", USER_SERVICE_URL: "http://user:4004/", INTERNAL_SERVICE_KEY: "k".repeat(32) };

describe("configuration", () => {
  it("needs only the token secret in development", () => {
    expect(load(JWT)).toMatchObject({
      app: { environment: "development" },
      auth: { accessTtlMinutes: 15, refreshTtlDays: 7, bcryptSaltRounds: 12, googleClientId: undefined },
      clients: { userServiceUrl: "http://localhost:4004", notificationServiceUrl: "http://localhost:4005" },
      mailer: { kind: "service" },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
    expect(() => load({ JWT_ACCESS_SECRET: "short" })).toThrow("at least 32");
  });

  it("uses its own database, auth_db, unless told otherwise", () => {
    expect(load(JWT).database.url).toBe("mongodb://127.0.0.1:27017/auth_db");
    expect(load({ ...JWT, MONGODB_URI: "mongodb://db:27017/elsewhere" }).database.url).toBe("mongodb://db:27017/elsewhere");
  });

  it("is production when nothing says otherwise and NODE_ENV does", () => {
    expect(() => load({ NODE_ENV: "production", ...JWT })).toThrow("NOTIFICATION_SERVICE_URL is required in production");
    expect(load({ NODE_ENV: "production", APP_ENV: "test", ...JWT }).app.environment).toBe("test");
  });

  it.each(OTHERS)("production refuses to start without %s", (key) => {
    expect(load(production).clients.userServiceUrl).toBe("http://user:4004");
    expect(() => load({ ...production, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses to keep emails in memory", () => {
    expect(() => load({ ...production, MAILER: "memory" })).toThrow("MAILER=memory is for tests only");
  });

  it("production refuses the public development key, and no error repeats a value", () => {
    const { internalServiceKey } = load(JWT).clients;
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: internalServiceKey })).toThrow("public development key");
    expect(() => load({ ...production, JWT_ACCESS_SECRET: "my-leaky-secret" })).toThrow(/^(?!.*my-leaky-secret)/);
  });
});
