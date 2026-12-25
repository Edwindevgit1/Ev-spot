/* Unit tests for how often one client may ask. */
import { describe, expect, it } from "vitest";
import type { AppError } from "../utils/app-error";
import { addressKey, RateLimitService } from "./rate-limit.service";

const IP = "203.0.113.9";
const rule = { name: "login", limit: 2, windowMs: 60_000 };

describe("rate limits", () => {
  it("stop an address after its limit, say how long to wait, and start again afterwards", () => {
    const service = new RateLimitService();
    const start = 1_000_000;
    service.check(IP, rule, start);
    service.check(IP, rule, start);
    // Another address, and another route, have their own count.
    service.check("203.0.113.8", rule, start);
    service.check(IP, { ...rule, name: "signup" }, start);

    let refused: AppError | undefined;
    try {
      service.check(IP, rule, start + 20_000);
    } catch (e) {
      refused = e as AppError;
    }
    expect(refused?.statusCode).toBe(429);
    expect(refused?.headers).toMatchObject({ "Retry-After": "40" });

    expect(() => service.check(IP, rule, start + 60_000)).not.toThrow();
  });

  it("count an IPv6 block as one client, and an IPv4 address as itself", () => {
    expect(addressKey("2001:db8:1:200::1")).toBe(addressKey("2001:db8:1:2ff:aaaa:bbbb:cccc:dddd"));
    expect(addressKey("2001:db8:1:200::1")).not.toBe(addressKey("2001:db8:1:300::1"));
    expect(addressKey("::1")).not.toBe(addressKey("2001:db8::1"));
    expect(addressKey("::ffff:203.0.113.9")).toBe(addressKey("203.0.113.9"));
    expect(addressKey("203.0.113.9")).not.toBe(addressKey("203.0.113.8"));
  });
});
