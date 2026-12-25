/* Unit tests for the calls this service makes to the auth service. `fetch` is replaced, so nothing reaches the network. */
import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../utils/app-error";
import { HttpAuthClient } from "./http-auth.client";

afterEach(() => vi.unstubAllGlobals());

const client = new HttpAuthClient(new ConfigService({ clients: { authServiceUrl: "http://auth.test", internalServiceKey: "the-service-key" } }));

describe("ending sessions", () => {
  it("sends the account id with the service key", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await client.revokeSessions("u1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://auth.test/internal/sessions/revoke");
    expect(init).toMatchObject({ method: "POST", body: '{"userId":"u1"}', headers: { "x-evspot-service-key": "the-service-key" } });
  });

  it("tries again after a failure, and stops once it worked", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await client.revokeSessions("u1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after three tries without failing the block that asked for it", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(client.revokeSessions("u1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("asking about credentials", () => {
  it("reads the answer, and treats an account without credentials as having no password", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ success: true, data: { hasPassword: true, emailVerified: true } })),
    );
    expect(await client.credentials("u1")).toEqual({ hasPassword: true, emailVerified: true });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    expect(await client.credentials("u1")).toEqual({ hasPassword: false, emailVerified: false });
  });

  it("fails with 503 when the auth service does not answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const error = (await client.credentials("u1").catch((e: unknown) => e)) as AppError;
    expect([error.statusCode, error.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
  });
});
