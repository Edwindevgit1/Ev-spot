import { describe, expect, it } from "vitest";
import { SERVICE_NAMES, serviceUrlVariable } from "../constants/services.ts";
import { parseEnv } from "./env.ts";

const SECRET = "s".repeat(32);
const production = { APP_ENV: "production", JWT_ACCESS_SECRET: SECRET, ...Object.fromEntries(SERVICE_NAMES.map((n) => [serviceUrlVariable(n), `http://${n}:4000`])) };

describe("the environment", () => {
  it("needs only the token secret in development", () => {
    const env = parseEnv({ JWT_ACCESS_SECRET: SECRET });
    expect(env).toMatchObject({ APP_ENV: "development", PORT: 4000, CORS_ORIGINS: ["http://localhost:5173"], TRUST_PROXY_HOPS: 1 });
    expect(env.services.booking).toBe("http://localhost:4007");
  });

  it("allows no other origin in production unless one is named", () => {
    expect(parseEnv(production).CORS_ORIGINS).toEqual([]);
    expect(parseEnv({ ...production, CORS_ORIGINS: "https://a.example, https://b.example" }).CORS_ORIGINS).toEqual(["https://a.example", "https://b.example"]);
  });

  it("is production when NODE_ENV says so and APP_ENV does not say otherwise", () => {
    expect(() => parseEnv({ NODE_ENV: "production", JWT_ACCESS_SECRET: SECRET })).toThrow("BOOKING_SERVICE_URL is required in production");
  });

  it("names everything that is wrong at once, and shows no values", () => {
    const bad = () => parseEnv({ ...production, JWT_ACCESS_SECRET: "short-secret", WALLET_SERVICE_URL: "", CHAT_SERVICE_URL: "http://chat:4012/internal", PORT: "x" });
    expect(bad).toThrow(/JWT_ACCESS_SECRET must be at least 32 characters/);
    expect(bad).toThrow(/WALLET_SERVICE_URL is required in production/);
    expect(bad).toThrow(/CHAT_SERVICE_URL is not a service address/);
    expect(bad).toThrow(/PORT/);
    expect(bad).not.toThrow(/short-secret/);
  });

  it.each(["*", "https://app.example/", "app.example", "null"])("refuses %s as a web origin", (origin) => {
    expect(() => parseEnv({ ...production, CORS_ORIGINS: origin })).toThrow(/CORS_ORIGINS/);
  });

  it("takes a Redis address or none, and never repeats a wrong one", () => {
    expect(parseEnv({ ...production, REDIS_URL: "" }).REDIS_URL).toBeUndefined();
    expect(parseEnv({ ...production, REDIS_URL: "rediss://user:pass@cache:6380" }).REDIS_URL).toBe("rediss://user:pass@cache:6380");
    const bad = () => parseEnv({ ...production, REDIS_URL: "http://user:hush-hush@cache" });
    expect(bad).toThrow(/REDIS_URL is not a Redis address/);
    expect(bad).not.toThrow(/hush-hush/);
  });

  it.each(["ftp://x", "http://user:pass@x", "http://x?y=1", "nonsense"])("refuses %s as a service address", (url) => {
    expect(() => parseEnv({ ...production, AUTH_SERVICE_URL: url })).toThrow(/AUTH_SERVICE_URL/);
  });
});
