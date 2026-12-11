import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { parseTrustProxy } from "./trustProxy.js";

describe("parseTrustProxy", () => {
  it("keeps the previous behaviour when unset: one hop in production, none otherwise", () => {
    expect(parseTrustProxy(undefined, true)).toBe(1);
    expect(parseTrustProxy(undefined, false)).toBe(0);
    expect(parseTrustProxy("  ", true)).toBe(1);
  });

  it("accepts a hop count", () => {
    expect(parseTrustProxy("0", true)).toBe(0);
    expect(parseTrustProxy("2", false)).toBe(2);
    expect(parseTrustProxy("6", false)).toBeNull();
  });

  it("accepts exact proxies: addresses, CIDR ranges and named ranges", () => {
    expect(parseTrustProxy("loopback, 10.0.0.0/8,172.16.0.5,fd00::/8", true)).toEqual(["loopback", "10.0.0.0/8", "172.16.0.5", "fd00::/8"]);
  });

  it.each(["true", "*", "10.0.0.0/33", "fd00::/129", "10.0.0.1/8/1", "example.com", "loopback,nope", ","])("refuses %s", (v) => {
    expect(parseTrustProxy(v, true)).toBeNull();
  });
});

/** The topology, as Express applies it: who may set the client address with X-Forwarded-For. */
describe("trust proxy topology", () => {
  const appTrusting = (raw: string) => {
    const app = express();
    app.set("trust proxy", parseTrustProxy(raw, true));
    app.get("/ip", (req, res) => res.json({ ip: req.ip }));
    return app;
  };
  const ipOf = async (raw: string, xff?: string) => {
    const r = request(appTrusting(raw)).get("/ip");
    return (await (xff ? r.set("X-Forwarded-For", xff) : r)).body.ip as string;
  };

  it("ignores X-Forwarded-For from a client that is not a listed proxy", async () => {
    // Supertest connects from 127.0.0.1, which is not in the list: the header is the client's own invention.
    expect(await ipOf("10.1.2.3", "203.0.113.9")).toMatch(/127\.0\.0\.1/);
  });

  it("believes X-Forwarded-For only when the connection comes from a listed proxy", async () => {
    expect(await ipOf("loopback", "203.0.113.9")).toBe("203.0.113.9");
  });

  it("with no trusted proxy, never believes the header", async () => {
    expect(await ipOf("0", "203.0.113.9")).toMatch(/127\.0\.0\.1/);
  });

  it("through one trusted proxy, uses the address that proxy saw, not what the client prepended", async () => {
    // The client sends "1.1.1.1"; the proxy (loopback) appends the address it saw, 198.51.100.7.
    expect(await ipOf("loopback", "1.1.1.1, 198.51.100.7")).toBe("198.51.100.7");
  });
});
