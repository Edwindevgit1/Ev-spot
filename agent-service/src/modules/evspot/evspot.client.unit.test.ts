import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "./errors.js";
import { EvSpotClient } from "./evspot.client.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const clientWith = (impl: (url: URL, init: RequestInit) => Promise<Response>) => {
  const fetchMock = vi.fn(impl);
  return { client: new EvSpotClient("http://evspot.test", 1000, "agent-key-for-tests-agent-key-for-tests", fetchMock as unknown as typeof fetch), fetchMock };
};

describe("EvSpotClient", () => {
  it("returns `data`, and sends the driver's access cookie and session header, refusing redirects", async () => {
    const { client, fetchMock } = clientWith(async () => json(200, { success: true, message: "ok", data: { a: 1 } }));
    const data = await client.request({ path: "/cars", query: { lat: 9.9, skip: undefined }, credentials: new UpstreamCredentials(DRIVER_ID, TOKEN), requestId: "rid-12345678" });
    expect(data).toEqual({ a: 1 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("http://evspot.test/cars?lat=9.9");
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({
      cookie: `ev_${DRIVER_ID}_access=${TOKEN}`,
      "x-session-role": DRIVER_ID,
      "x-request-id": "rid-12345678",
      "x-evspot-agent-key": "agent-key-for-tests-agent-key-for-tests",
    });
  });

  it("sends no credentials for public calls", async () => {
    const { client, fetchMock } = clientWith(async () => json(200, { success: true, message: "live" }));
    await client.health();
    const headers = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    expect(headers.cookie).toBeUndefined();
    expect(headers["x-session-role"]).toBeUndefined();
  });

  it("turns a 4xx into EvSpotApiError with the server's code and message", async () => {
    const { client } = clientWith(async () => json(409, { success: false, message: "That slot was just taken.", code: "SLOT_TAKEN" }));
    await expect(client.request({ path: "/bookings", method: "POST", body: {} })).rejects.toMatchObject({ status: 409, code: "SLOT_TAKEN", message: "That slot was just taken." });
    await expect(client.request({ path: "/bookings" })).rejects.toBeInstanceOf(EvSpotApiError);
  });

  it.each([
    ["a 5xx", async () => json(500, { success: false, message: "Something went wrong" }), "server_error"],
    ["a non-JSON body (e.g. a proxy error page)", async () => new Response("<html>Bad gateway</html>", { status: 502 }), "server_error"],
    ["a 200 that is not the EV Spot shape", async () => json(200, { hello: "world" }), "bad_response"],
    [
      "a network failure",
      async () => {
        throw new TypeError("fetch failed");
      },
      "network",
    ],
    [
      "a timeout",
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      "timeout",
    ],
  ])("treats %s as unavailable", async (_label, impl, reason) => {
    const { client } = clientWith(impl);
    const err = await client.request({ path: "/auth/me" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EvSpotUnavailableError);
    expect((err as EvSpotUnavailableError).reason).toBe(reason);
  });

  it.each(["auth/me", "/../admin", "/a//b", "/a?b=1", "/a b", "//evil.test/x", "/a/%2e%2e/b", "/a/%2E%2e", "/a/%2fetc", "/a/%5c"])("refuses a path that could change the target: %s", async (path) => {
    const { client, fetchMock } = clientWith(async () => json(200, { success: true, message: "ok" }));
    await expect(client.request({ path })).rejects.toThrow(/Unsafe EV Spot path/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
