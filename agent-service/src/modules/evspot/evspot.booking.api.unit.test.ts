import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "./errors.js";
import { BOOKING_CREATE_TIMEOUT_MS, EvSpotApi } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const STATION = "64b0000000000000000000d1";
const CAR = "64b0000000000000000000c1";
const req = { stationId: STATION, carId: CAR, startsAt: "2026-12-12T04:30:00.000Z", socCurrent: 20, socTarget: 80, clientRequestId: "0b9c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3" };
const apiWith = (impl: (url: URL, init: RequestInit) => Promise<Response>) => {
  const fetchMock = vi.fn(impl);
  return { api: new EvSpotApi(new EvSpotClient("http://evspot.test", 1000, "k".repeat(40), fetchMock as unknown as typeof fetch)), fetchMock };
};

describe("createBooking: timeout and network failures", () => {
  it("uses its own, longer timeout than a read", async () => {
    const { api, fetchMock } = apiWith(async () => {
      throw new DOMException("t", "TimeoutError");
    });
    await expect(api.createBooking(creds, req)).rejects.toMatchObject({ name: "EvSpotUnavailableError", reason: "timeout" });
    expect(BOOKING_CREATE_TIMEOUT_MS).toBeGreaterThan(1000);
    expect(fetchMock.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });

  it("gives the call BOOKING_CREATE_TIMEOUT_MS, not the client's 1000 ms default (and reads keep the default)", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const { api } = apiWith(async () => new Response(JSON.stringify({ success: true, message: "ok", data: { balancePaise: 1 } }), { status: 200 }));
      await api.walletBalance(creds);
      await api.createBooking(creds, req).catch(() => undefined);
      expect(timeout.mock.calls.map((c) => c[0])).toEqual([1000, BOOKING_CREATE_TIMEOUT_MS]);
    } finally {
      timeout.mockRestore();
    }
  });

  it("treats a dropped connection as unavailable, never as a refusal", async () => {
    const { api } = apiWith(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(api.createBooking(creds, req)).rejects.toMatchObject({ reason: "network" });
  });
});

describe("credentials never leak", () => {
  it("keeps the driver's token out of every error, its message, its serialisation and its stack", async () => {
    const cases: Array<() => Promise<unknown>> = [
      () => apiWith(async () => new Response(JSON.stringify({ success: false, message: "no", code: "X" }), { status: 409 })).api.createBooking(creds, req),
      () => apiWith(async () => new Response("oops", { status: 502 })).api.createBooking(creds, req),
      () =>
        apiWith(async () => {
          throw new TypeError("fetch failed");
        }).api.createBooking(creds, req),
      () => apiWith(async () => new Response(JSON.stringify({ success: true, message: "ok", data: { nope: 1 } }), { status: 201 })).api.createBooking(creds, req),
    ];
    for (const run of cases) {
      const e = (await run().catch((x: unknown) => x)) as Error;
      expect(e).toBeInstanceOf(Error);
      expect([e.message, e.stack ?? "", JSON.stringify(e), String(e)].join("\n")).not.toContain(TOKEN);
      expect(e instanceof EvSpotApiError || e instanceof EvSpotUnavailableError).toBe(true);
    }
  });

  it("writes nothing to the console, and the credentials object hides the token when serialised or printed", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { api } = apiWith(async () => new Response(JSON.stringify({ success: true, message: "ok", data: { booking: {}, replayed: false } }), { status: 201 }));
    await api.createBooking(creds, req).catch(() => undefined);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
    expect(JSON.stringify(creds)).not.toContain(TOKEN);
    expect(JSON.stringify({ creds })).toContain("[redacted]");
    expect(Object.values(creds as unknown as Record<string, unknown>).join()).not.toContain(TOKEN);
  });
});
