/* Unit tests for how a request is read: the client's address, and cookies. */
import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { clientAddress, parseCookies } from "./http-request";

describe("client address", () => {
  const from = (header: string | undefined, hops: number) => clientAddress({ headers: header === undefined ? {} : { "x-forwarded-for": header }, socket: {} } as Request, hops);

  it("is what the proxy added, never what the client wrote before it", () => {
    expect(from("203.0.113.9", 1)).toBe("203.0.113.9");
    expect(from("1.2.3.4, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(from("1.2.3.4, 203.0.113.9, 10.0.0.2", 2)).toBe("203.0.113.9");
  });

  it("copes with a short or missing list", () => {
    expect(from("203.0.113.9", 3)).toBe("203.0.113.9");
    expect(from(undefined, 1)).toBe("unknown");
  });
});

describe("cookies", () => {
  it("reads the header, keeps the first of two with one name, and skips nonsense", () => {
    expect(parseCookies("a=1; b=x=y; a=2; nonsense; =z")).toEqual({ a: "1", b: "x=y" });
    expect(parseCookies(undefined)).toEqual({});
  });
});
