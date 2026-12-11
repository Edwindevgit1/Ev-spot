import type { NextFunction, Request } from "express";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "../errors/AppError.js";
import { AGENT_KEY_HEADER, agentServiceIdentity } from "./agentService.middleware.js";
import { rateLimitKey } from "./rateLimit.middleware.js";

const KEY = "k".repeat(40);
const reqWith = (header?: string, extra: Partial<Request> = {}) => ({ get: (name: string) => (name === AGENT_KEY_HEADER ? header : undefined), ip: "203.0.113.5", ...extra }) as unknown as Request;
const run = (expected: string | undefined, header?: string) => {
  const req = reqWith(header);
  const next = vi.fn() as unknown as NextFunction & { mock: { calls: unknown[][] } };
  agentServiceIdentity(expected)(req, {} as never, next);
  return { req, err: next.mock.calls[0]![0] as AppError | undefined };
};

describe("agentServiceIdentity", () => {
  it("leaves ordinary requests (no header) exactly as they were", () => {
    const { req, err } = run(KEY);
    expect(err).toBeUndefined();
    expect(req.viaAgent).toBeUndefined();
  });

  it("marks a call with the right key as coming from the agent service", () => {
    const { req, err } = run(KEY, KEY);
    expect(err).toBeUndefined();
    expect(req.viaAgent).toBe(true);
  });

  it("refuses a wrong key, a key of another length, and any key when none is configured", () => {
    for (const [expected, presented] of [
      [KEY, "x".repeat(40)],
      [KEY, KEY.slice(1)],
      [KEY, ""],
      [undefined, KEY],
    ] as const) {
      const { req, err } = run(expected, presented);
      expect([err?.statusCode, err?.code]).toEqual([401, "AGENT_KEY_INVALID"]);
      expect(req.viaAgent).toBeUndefined();
    }
  });
});

describe("rateLimitKey", () => {
  const user = { userId: "64b000000000000000000001", role: "user" as const };

  it("gives each driver their own allowance on calls from the agent service", () => {
    expect(rateLimitKey(reqWith(undefined, { viaAgent: true, user }))).toBe("agent-driver:64b000000000000000000001");
  });

  it("keys everything else by client address, as before (express-rate-limit's default key)", () => {
    expect(rateLimitKey(reqWith(undefined, { user }))).toBe("203.0.113.5");
    expect(rateLimitKey(reqWith(undefined, { viaAgent: true }))).toBe("203.0.113.5");
    expect(rateLimitKey(reqWith(undefined, {}))).toBe("203.0.113.5");
  });
});
