import { afterEach, describe, expect, it, vi } from "vitest";
import authConfig from "../auth/config/auth.config";
import type { ClientsConfig } from "../clients/config/clients-config.type";
import clientsConfig from "../clients/config/clients.config";
import databaseConfig from "../database/config/database.config";
import type { NoticesConfig } from "../notices/config/notices-config.type";
import noticesConfig from "../notices/config/notices.config";
import appConfig from "./app.config";

/** Every config, read from these variables alone. */
function load(source: Record<string, string>) {
  vi.unstubAllEnvs();
  for (const name of [
    "APP_ENV",
    "NODE_ENV",
    "MONGODB_URI",
    "JWT_ACCESS_SECRET",
    "RABBITMQ_URL",
    "LOG_LEVEL",
    "USER_SERVICE_URL",
    "BOOKING_SERVICE_URL",
    "NOTIFICATION_SERVICE_URL",
    "INTERNAL_SERVICE_KEY",
  ])
    vi.stubEnv(name, source[name] ?? "");
  return { app: appConfig(), auth: authConfig(), clients: clientsConfig() as ClientsConfig, database: databaseConfig(), notices: noticesConfig() as NoticesConfig };
}
afterEach(() => vi.unstubAllEnvs());

const SECRET = "a-secret-that-is-at-least-32-characters";
const production = {
  APP_ENV: "production",
  JWT_ACCESS_SECRET: SECRET,
  USER_SERVICE_URL: "http://user:4004/",
  BOOKING_SERVICE_URL: "http://booking:4007",
  NOTIFICATION_SERVICE_URL: "http://notification:4005",
  INTERNAL_SERVICE_KEY: "an-internal-key-of-at-least-32-characters",
};

describe("the environment", () => {
  it("has development defaults, with only the JWT secret required", () => {
    expect(load({ JWT_ACCESS_SECRET: SECRET })).toMatchObject({
      app: { environment: "development", port: 4012 },
      database: { url: "mongodb://127.0.0.1:27017/chat_db" },
      clients: { userServiceUrl: "http://localhost:4004", bookingServiceUrl: "http://localhost:4007", notificationServiceUrl: "http://localhost:4005" },
    });
    expect(() => load({})).toThrow("JWT_ACCESS_SECRET is required");
  });

  it("requires every other service's address and a real key in production, and never repeats a value", () => {
    expect(load(production).clients.userServiceUrl).toBe("http://user:4004");
    for (const key of ["USER_SERVICE_URL", "BOOKING_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"]) {
      expect(() => load({ ...production, [key]: "" })).toThrow(`${key} is required in production`);
    }
    expect(() => load({ ...production, INTERNAL_SERVICE_KEY: "evspot-development-internal-service-key-not-for-production" })).toThrow("public development key");
    expect(() => load({ ...production, JWT_ACCESS_SECRET: "short-secret" })).not.toThrow(/short-secret/);
  });

  it("takes only a RabbitMQ address for RabbitMQ, and none at all", () => {
    expect(load(production).notices.rabbitmqUrl).toBeUndefined();
    expect(load({ ...production, RABBITMQ_URL: "amqp://evspot:p%40ss:word@rabbitmq:5672" }).notices.rabbitmqUrl).toBe("amqp://evspot:p%40ss:word@rabbitmq:5672");
    expect(() => load({ ...production, RABBITMQ_URL: "http://rabbitmq:5672" })).toThrow("RABBITMQ_URL must be an amqp:// or amqps:// address");
  });
});
