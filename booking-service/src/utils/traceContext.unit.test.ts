import { afterEach, describe, expect, it, vi } from "vitest";
import { UserServiceClient } from "@/services/clients/userService.client";
import { traceFields, traceHeaders, withTrace } from "./traceContext";

const TRACE = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => vi.unstubAllGlobals());

describe("trace context", () => {
  it("is empty outside a request", () => {
    expect(traceHeaders()).toEqual({});
  });

  it("holds the request's trace and id, and nothing else of it", () => {
    const headers = new Headers({ traceparent: TRACE, tracestate: "a=1", "x-request-id": "r-1", cookie: "secret", "x-evspot-service-key": "secret" });
    expect(withTrace(headers, traceHeaders)).toEqual({ traceparent: TRACE, tracestate: "a=1", "x-request-id": "r-1" });
  });

  it("names the request and its trace for the log lines", () => {
    expect(withTrace(new Headers({ traceparent: TRACE, "x-request-id": "r-1" }), traceFields)).toEqual({ requestId: "r-1", traceId: "0af7651916cd43dd8448eb211c80319c" });
    expect(withTrace(new Headers(), traceFields)).toEqual({});
    expect(traceFields()).toEqual({});
  });

  it("keeps requests that run at the same time apart", async () => {
    const one = (id: string) =>
      withTrace(new Headers({ "x-request-id": id }), async () => {
        await later();
        return traceHeaders()["x-request-id"];
      });
    expect(await Promise.all([one("a"), one("b"), one("c")])).toEqual(["a", "b", "c"]);
    expect(traceHeaders()).toEqual({});
  });

  it("goes along on a call to another service, which cannot lose its key to it", async () => {
    const sent = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => Response.json({ success: true, data: { accounts: [] } }));
    vi.stubGlobal("fetch", sent);
    const client = new UserServiceClient("http://user", "the-key");
    await withTrace(new Headers({ traceparent: TRACE }), () => client.accounts(["a".repeat(24)]));
    expect(sent.mock.calls[0]![1].headers).toEqual({ traceparent: TRACE, "x-evspot-service-key": "the-key" });
  });
});
