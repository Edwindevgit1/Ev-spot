import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { HttpUserClient } from "../clients/user/http-user.client";
import { traceContext, traceFields, traceHeaders } from "./trace-context";

const TRACE = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
/** What `work` answers inside a request with these headers. */
const withTrace = <T>(headers: Record<string, string>, work: () => T): T => {
  let result!: T;
  traceContext({ headers } as unknown as Request, {} as Response, () => void (result = work()));
  return result;
};
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => vi.unstubAllGlobals());

describe("trace context", () => {
  it("is empty outside a request", () => {
    expect(traceHeaders()).toEqual({});
  });

  it("holds the request's trace and id, and nothing else of it", () => {
    const headers = { traceparent: TRACE, tracestate: "a=1", "x-request-id": "r-1", cookie: "secret", "x-evspot-service-key": "secret" };
    expect(withTrace(headers, traceHeaders)).toEqual({ traceparent: TRACE, tracestate: "a=1", "x-request-id": "r-1" });
  });

  it("names the request and its trace for the log lines", () => {
    expect(withTrace({ traceparent: TRACE, "x-request-id": "r-1" }, traceFields)).toEqual({ requestId: "r-1", traceId: "0af7651916cd43dd8448eb211c80319c" });
    expect(withTrace({}, traceFields)).toEqual({});
    expect(traceFields()).toEqual({});
  });

  it("keeps requests that run at the same time apart", async () => {
    const one = (id: string) =>
      withTrace({ "x-request-id": id }, async () => {
        await later();
        return traceHeaders()["x-request-id"];
      });
    expect(await Promise.all([one("a"), one("b"), one("c")])).toEqual(["a", "b", "c"]);
    expect(traceHeaders()).toEqual({});
  });

  it("goes along on a call to another service, which cannot lose its key to it", async () => {
    const sent = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => Response.json({ success: true, data: { accounts: [] } }));
    vi.stubGlobal("fetch", sent);
    const client = new HttpUserClient(new ConfigService({ clients: { userServiceUrl: "http://user", internalServiceKey: "the-key" } }));
    await withTrace({ traceparent: TRACE }, () => client.accounts(["a".repeat(24)]));
    expect(sent.mock.calls[0]![1].headers).toEqual({ traceparent: TRACE, "x-evspot-service-key": "the-key" });
  });
});
