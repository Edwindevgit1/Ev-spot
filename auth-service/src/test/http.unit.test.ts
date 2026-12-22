/* Unit tests for how a request is read: the environment, the client's address, cookies, rate limits and secure cookies. */
import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { errorMiddleware } from "@/middlewares/error.middleware";
import { addressKey, RateLimitMiddleware } from "@/middlewares/rateLimit.middleware";
import { AuthCookies } from "@/utils/authCookies";
import { clientAddress, parseCookies } from "@/utils/httpRequest";

const secret = "s".repeat(32);
const PROD = { APP_ENV: "production", JWT_ACCESS_SECRET: secret, NOTIFICATION_SERVICE_URL: "http://notification:4005", USER_SERVICE_URL: "http://user:4004/", INTERNAL_SERVICE_KEY: "k".repeat(32) };

describe("environment", () => {
  it("needs only the token secret in development", () => {
    expect(parseEnv({ JWT_ACCESS_SECRET: secret })).toMatchObject({ APP_ENV: "development", USER_SERVICE_URL: "http://localhost:4004", isProd: false });
    expect(() => parseEnv({})).toThrow("JWT_ACCESS_SECRET is required");
    expect(() => parseEnv({ JWT_ACCESS_SECRET: "short" })).toThrow("at least 32");
  });

  it("uses its own database, auth_db, unless told otherwise", () => {
    expect(parseEnv({ JWT_ACCESS_SECRET: secret }).MONGODB_URI).toBe("mongodb://127.0.0.1:27017/auth_db");
    expect(parseEnv({ JWT_ACCESS_SECRET: secret, MONGODB_URI: "mongodb://db:27017/elsewhere" }).MONGODB_URI).toBe("mongodb://db:27017/elsewhere");
  });

  it("is production when nothing says otherwise and NODE_ENV does, as under next start", () => {
    expect(() => parseEnv({ NODE_ENV: "production", JWT_ACCESS_SECRET: secret })).toThrow("NOTIFICATION_SERVICE_URL is required in production");
    expect(parseEnv({ NODE_ENV: "production", APP_ENV: "test", JWT_ACCESS_SECRET: secret }).isProd).toBe(false);
  });

  it.each(["NOTIFICATION_SERVICE_URL", "USER_SERVICE_URL", "INTERNAL_SERVICE_KEY"])("production refuses to start without %s", (key) => {
    expect(parseEnv(PROD).USER_SERVICE_URL).toBe("http://user:4004");
    expect(() => parseEnv({ ...PROD, [key]: "" })).toThrow(`${key} is required in production`);
  });

  it("production refuses to keep emails in memory", () => {
    expect(() => parseEnv({ ...PROD, MAILER: "memory" })).toThrow("MAILER=memory is for tests only");
  });

  it("production refuses the public development key, and no error repeats a value", () => {
    const { INTERNAL_SERVICE_KEY } = parseEnv({ JWT_ACCESS_SECRET: secret });
    expect(() => parseEnv({ ...PROD, INTERNAL_SERVICE_KEY })).toThrow("public development key");
    expect(() => parseEnv({ ...PROD, JWT_ACCESS_SECRET: "my-leaky-secret" })).toThrow(/^(?!.*my-leaky-secret)/);
  });
});

describe("client address", () => {
  const from = (header: string | undefined, hops: number) => clientAddress(new Headers(header === undefined ? {} : { "x-forwarded-for": header }), hops);

  it("is what the proxy added, never what the client wrote before it", () => {
    expect(from("203.0.113.9", 1)).toBe("203.0.113.9");
    expect(from("1.2.3.4, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(from("1.2.3.4, 203.0.113.9, 10.0.0.2", 2)).toBe("203.0.113.9");
  });

  it("copes with a short or missing list", () => {
    expect(from("203.0.113.9", 3)).toBe("203.0.113.9");
    expect(from(undefined, 1)).toBe("unknown");
  });

  it("counts an IPv6 block as one client, and an IPv4 address as itself", () => {
    expect(addressKey("2001:db8:1:200::1")).toBe(addressKey("2001:db8:1:2ff:aaaa:bbbb:cccc:dddd"));
    expect(addressKey("2001:db8:1:200::1")).not.toBe(addressKey("2001:db8:1:300::1"));
    expect(addressKey("::1")).not.toBe(addressKey("2001:db8::1"));
    expect(addressKey("::ffff:203.0.113.9")).toBe(addressKey("203.0.113.9"));
    expect(addressKey("203.0.113.9")).not.toBe(addressKey("203.0.113.8"));
  });
});

describe("rate limits", () => {
  const request = (ip: string) => ({ ip }) as IHttpRequest;
  const limit = { name: "login", limit: 2, windowMs: 60_000 };

  it("stops an address after its limit, says how long to wait, and starts again afterwards", () => {
    let now = 1_000_000;
    const limiter = new RateLimitMiddleware(true, () => now);
    limiter.check(request("203.0.113.9"), limit);
    limiter.check(request("203.0.113.9"), limit);
    // Another address, and another route, have their own count.
    limiter.check(request("203.0.113.8"), limit);
    limiter.check(request("203.0.113.9"), { ...limit, name: "signup" });

    now += 20_000;
    let refused: unknown;
    try {
      limiter.check(request("203.0.113.9"), limit);
    } catch (e) {
      refused = e;
    }
    const res = errorMiddleware(refused);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("40");

    now += 40_000;
    expect(() => limiter.check(request("203.0.113.9"), limit)).not.toThrow();
  });

  it("is off in tests only", () => {
    const off = new RateLimitMiddleware(false);
    for (let i = 0; i < 5; i++) off.check(request("203.0.113.9"), limit);
  });
});

describe("cookies", () => {
  it("reads the header, keeps the first of two with one name, and skips nonsense", () => {
    expect(parseCookies("a=1; b=x=y; a=2; nonsense; =z")).toEqual({ a: "1", b: "x=y" });
    expect(parseCookies(null)).toEqual({});
  });

  it("are Secure in production", () => {
    const header = (secure: boolean) => {
      const res = NextResponse.json({});
      new AuthCookies(secure, 15, 7).set(res, "admin", "a", "r");
      return res.headers.getSetCookie().join();
    };
    expect(header(true).match(/Secure/g)).toHaveLength(2);
    expect(header(false)).not.toContain("Secure");
  });
});
