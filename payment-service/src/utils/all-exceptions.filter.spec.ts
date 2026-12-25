import { type ArgumentsHost, Logger, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "./all-exceptions.filter";
import { AppError } from "./app-error";

beforeAll(() => Logger.overrideLogger(false));
afterAll(() => Logger.overrideLogger(["log", "error", "warn"]));

/** What the client is sent when a request throws this. */
function answer(exception: unknown) {
  const sent = { status: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  const response = {
    headersSent: false,
    status: vi.fn((status: number) => ((sent.status = status), response)),
    set: vi.fn((headers: Record<string, string>) => (Object.assign(sent.headers, headers), response)),
    json: vi.fn((body: unknown) => void (sent.body = body)),
  };
  new AllExceptionsFilter().catch(exception, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
  return sent;
}

describe("what a request that fails is answered with", () => {
  it("keeps an error's status, its code and its extra headers", () => {
    expect(answer(new AppError("Please log in.", 401, "UNAUTHENTICATED"))).toMatchObject({ status: 401, body: { success: false, code: "UNAUTHENTICATED", message: "Please log in." } });
    expect(answer(new AppError("Slow down.", 429, undefined, undefined, { "Retry-After": "5" }))).toMatchObject({ status: 429, headers: { "Retry-After": "5" } });
  });

  it("answers Nest's own 404, and what the body parser refuses, in the same shape", () => {
    expect(answer(new NotFoundException("Cannot GET /x"))).toMatchObject({ status: 404, body: { success: false, code: "NOT_FOUND" } });
    expect(answer(Object.assign(new Error("too large"), { status: 413 }))).toMatchObject({ status: 413, body: { code: "BAD_JSON" } });
  });

  it("says nothing about an error it does not know", () => {
    const { status, body } = answer(new Error("connect ECONNREFUSED 10.0.0.7:27017"));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("10.0.0.7");
  });
});
