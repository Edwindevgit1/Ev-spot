import { AxiosError } from "axios";
import { describe, expect, it } from "vitest";
import { AgentContractError, AgentInputError } from "../services/agent.service";
import { apiError, networkError, timeoutError } from "../test/data";
import { retryAfterSeconds, toAgentError } from "./agentErrors";

describe("toAgentError: every real agent error, by what the chat has to do", () => {
  it.each([
    ["error-validation-empty", "invalid_input", false, 400],
    ["error-bad-client-id", "invalid_input", false, 400],
    ["error-bad-station-id", "invalid_input", false, 400],
    ["error-unauthenticated", "auth", true, 401],
    ["error-not-found", "not_found", false, 404],
    ["error-conversation-busy", "busy", true, 409],
    ["error-conversation-closed", "closed", false, 409],
    ["error-rate-limited", "rate_limited", true, 429],
    ["error-llm-unavailable", "unavailable", true, 503],
    ["error-internal", "server", true, 500],
  ])("%s -> %s (retryable: %s)", (name, kind, retryable, status) => {
    const e = toAgentError(apiError(name));
    expect([e.kind, e.retryable, e.status]).toEqual([kind, retryable, status]);
    expect(e.message.length).toBeGreaterThan(0);
  });

  it("keeps the agent service's own driver-facing message and code", () => {
    expect(toAgentError(apiError("error-conversation-busy"))).toMatchObject({ code: "CONVERSATION_BUSY", message: "Still working on your last message. Please wait a moment." });
    expect(toAgentError(apiError("error-llm-unavailable")).message).toBe("The assistant is unavailable right now. You can still find stations on the map.");
  });

  it("403: a blocked account is told apart from any other refusal; neither can be retried", () => {
    const blocked = apiError("error-unauthenticated");
    blocked.response!.status = 403;
    (blocked.response!.data as { code: string }).code = "ACCOUNT_BLOCKED";
    expect(toAgentError(blocked)).toMatchObject({ kind: "blocked", retryable: false });
    const other = apiError("error-unauthenticated");
    other.response!.status = 403;
    (other.response!.data as { code: string }).code = "FORBIDDEN";
    expect(toAgentError(other)).toMatchObject({ kind: "forbidden", retryable: false });
  });

  it("an unexpected 409 and an unexpected status are not retried", () => {
    const odd409 = apiError("error-conversation-busy");
    (odd409.response!.data as { code: string }).code = "SOMETHING_NEW";
    expect(toAgentError(odd409)).toMatchObject({ kind: "unknown", retryable: false });
    const teapot = apiError("error-not-found");
    teapot.response!.status = 418;
    expect(toAgentError(teapot).kind).toBe("unknown");
  });

  it("no response: a network failure, or a timeout; both can be retried with the same message", () => {
    expect(toAgentError(networkError())).toMatchObject({ kind: "network", retryable: true });
    expect(toAgentError(timeoutError())).toMatchObject({ kind: "timeout", retryable: true });
    expect(toAgentError(new AxiosError("x", "ETIMEDOUT")).kind).toBe("timeout");
  });

  it("a cancelled request is a retryable network error", () => {
    expect(toAgentError(new (class extends Error {})("c"))).toMatchObject({ kind: "unknown" });
    expect(toAgentError(new AxiosError("canceled", "ERR_CANCELED"))).toMatchObject({ kind: "network", retryable: true });
  });

  it("the agent's own errors: bad input is not retried; a bad answer can be (the stored answer is replayed)", () => {
    expect(toAgentError(new AgentInputError("Type a message."))).toMatchObject({ kind: "invalid_input", retryable: false });
    expect(toAgentError(new AgentContractError("POST x", ["a: b"]))).toMatchObject({ kind: "contract", retryable: true });
  });

  it("remembers whether the shared client already showed a toast: network and 5xx yes, 4xx no", () => {
    expect(toAgentError(networkError()).toastShown).toBe(true);
    expect(toAgentError(apiError("error-llm-unavailable")).toastShown).toBe(true);
    expect(toAgentError(apiError("error-internal")).toastShown).toBe(true);
    for (const n of ["error-conversation-busy", "error-rate-limited", "error-not-found", "error-validation-empty", "error-conversation-closed"])
      expect(toAgentError(apiError(n)).toastShown).toBe(false);
  });
});

describe("rate limits: the server's wait, when it gives one", () => {
  it("reads Retry-After in seconds", () => {
    expect(toAgentError(apiError("error-rate-limited", { "retry-after": "42" })).retryAfterSec).toBe(42);
  });
  it("reads Retry-After as a date", () => {
    const now = Date.UTC(2026, 11, 10, 6, 0, 0);
    expect(retryAfterSeconds({ "retry-after": new Date(now + 30_000).toUTCString() }, now)).toBe(30);
  });
  it("reads the reset of the RateLimit header when there is no Retry-After", () => {
    expect(retryAfterSeconds({ ratelimit: "limit=10, remaining=0, reset=17" })).toBe(17);
    expect(retryAfterSeconds({ RateLimit: "limit=10, remaining=0, reset=17" })).toBe(17);
  });
  it("says nothing when the server said nothing, or said something unusable", () => {
    expect(toAgentError(apiError("error-rate-limited")).retryAfterSec).toBeUndefined();
    expect(retryAfterSeconds({ "retry-after": "soon" })).toBeUndefined();
    expect(retryAfterSeconds(undefined)).toBeUndefined();
  });
  it("keeps the wait between 1 second and an hour", () => {
    expect(retryAfterSeconds({ "retry-after": "0" })).toBe(1);
    expect(retryAfterSeconds({ "retry-after": "999999" })).toBe(3600);
  });
  it("works with axios' own header object", () => {
    const e = apiError("error-rate-limited");
    e.response!.headers = new AxiosError("x").response?.headers ?? ({ get: (n: string) => (n.toLowerCase() === "retry-after" ? "9" : undefined) } as never);
    expect(toAgentError(e).kind).toBe("rate_limited");
  });
});
