import { describe, expect, it } from "vitest";
import { addressKey } from "../utils/clientAddress.ts";
import { RateLimiter, SharedRateLimiter } from "./rateLimit.ts";

describe("the rate limiter", () => {
  it("counts each address and each group apart, and starts again after a minute", () => {
    let now = 1_000_000;
    const limiter = new RateLimiter({ general: 2, signIn: 1, charger: 5 }, () => now);
    expect([limiter.hit("general", "1.1.1.1"), limiter.hit("general", "1.1.1.1")]).toEqual([null, null]);
    now += 15_000;
    expect(limiter.hit("general", "1.1.1.1")).toEqual({ limit: 2, seconds: 45 });
    expect(limiter.hit("general", "2.2.2.2")).toBeNull();
    expect(limiter.hit("signIn", "1.1.1.1")).toBeNull();
    now += 45_000;
    expect(limiter.hit("general", "1.1.1.1")).toBeNull();
  });

  it("asks the shared count by group and address, and counts by itself while there is no answer", async () => {
    const asked: unknown[] = [];
    let answer: number | null = 0;
    const count = (...call: unknown[]) => (asked.push(call), Promise.resolve(answer));
    const limiter = new SharedRateLimiter({ general: 1, signIn: 7, charger: 5 }, { count, close: () => undefined });
    expect(await limiter.hit("signIn", "2001:db8:1:2a01::1")).toBeNull();
    expect(asked).toEqual([["evspot:gateway:rate:signIn:2001:db8:1:2a00::/56", 7, 60_000]]);
    answer = 1_200;
    expect(await limiter.hit("general", "1.1.1.1")).toEqual({ limit: 1, seconds: 2 });
    answer = null;
    expect(await limiter.hit("general", "1.1.1.1")).toBeNull();
    expect(await limiter.hit("general", "1.1.1.1")).toMatchObject({ limit: 1 });
  });

  it("counts one IPv6 network as one client", () => {
    expect(addressKey("2001:db8:1:2a01::1")).toBe(addressKey("2001:db8:1:2aff:9::2"));
    expect(addressKey("2001:db8:1:2a01::1")).not.toBe(addressKey("2001:db8:1:2b01::1"));
    expect(addressKey("::1")).toBe("0:0:0:0::/56");
    expect(addressKey("10.0.0.1")).toBe("10.0.0.1");
  });
});
