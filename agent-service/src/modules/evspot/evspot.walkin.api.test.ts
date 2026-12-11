/*
 * The walk-in calls of EvSpotApi (Phase 6a: listWalkIns, createWalkIn) over real HTTP against a stub EV Spot server: the
 * request that goes out, the answers that are accepted, and every way the server can fail. No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DRIVER_ID, startStubServer, TOKEN, type StubReply, type StubServer } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "./errors.js";
import { type CreateWalkInRequest, EvSpotApi, WALK_IN_CREATE_TIMEOUT_MS } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

const AGENT_KEY = "k".repeat(40);
const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const STATION = "64b0000000000000000000d1";
const CAR = "64b0000000000000000000c1";
const KEY = "7c3d2e1f-0a9b-4c8d-9e7f-6a5b4c3d2e1f";
const req: CreateWalkInRequest = { stationId: STATION, carId: CAR, clientRequestId: KEY };

const ok = (data: unknown, status = 200): StubReply => ({ status, body: { success: true, message: "ok", data } });
const fail = (status: number, code: string | undefined, message: string): StubReply => ({ status, body: { success: false, message, ...(code ? { code } : {}) } });
/** The EV Spot server's driver-facing walk-in DTO (server/src/modules/walkin/dtos/walkIn.dto.ts). */
const walkInDto = (over: Record<string, unknown> = {}) => ({
  id: "64b0000000000000000000a1",
  clientRequestId: KEY,
  active: true,
  status: "requested",
  stationId: STATION,
  stationName: "Marine Drive Hub",
  stationCode: "EVS-000900",
  carLabel: "Nexon · KL-07-AB-1",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-11T06:00:00.000Z",
  ...over,
});

let stub: StubServer;
let api: EvSpotApi;
beforeAll(async () => {
  stub = await startStubServer();
  api = new EvSpotApi(new EvSpotClient(stub.url, 300, AGENT_KEY));
});
afterAll(async () => stub.close());
beforeEach(() => {
  stub.requests.length = 0;
  stub.handle(() => ({ status: 404, body: {} }));
});

describe("createWalkIn", () => {
  it("POSTs exactly the station, the car and the key, as the driver (session cookie, never the body), and returns a new walk-in", async () => {
    stub.handle(() => ok({ walkIn: walkInDto(), replayed: false }, 201));
    const res = await api.createWalkIn(creds, { ...req, ...({ userId: "someone-else", driverId: DRIVER_ID, feePaise: 0 } as object) }, "rid-12345678");
    expect(res).toMatchObject({ replayed: false, walkIn: { id: "64b0000000000000000000a1", status: "requested", clientRequestId: KEY } });
    const r = stub.requests[0]!;
    expect([r.method, r.path]).toEqual(["POST", "/walk-ins"]);
    // Only these three fields: no driver identity, fee, slot or anything the caller's object also held.
    expect(JSON.parse(r.body)).toEqual({ stationId: STATION, carId: CAR, clientRequestId: KEY });
    expect(r.headers).toMatchObject({ cookie: `ev_${DRIVER_ID}_access=${TOKEN}`, "x-session-role": DRIVER_ID, "x-evspot-agent-key": AGENT_KEY, "x-request-id": "rid-12345678" });
    expect(r.body).not.toContain(TOKEN);
  });

  it("returns a replay (200, replayed true) as the walk-in made earlier with the key", async () => {
    stub.handle(() => ok({ walkIn: walkInDto({ status: "accepted" }), replayed: true }));
    expect(await api.createWalkIn(creds, req)).toMatchObject({ replayed: true, walkIn: { id: "64b0000000000000000000a1", status: "accepted" } });
  });

  it("sends the key it is given, unchanged, every time: a retry is the same request", async () => {
    stub.handle(() => ok({ walkIn: walkInDto(), replayed: true }));
    await api.createWalkIn(creds, req);
    await api.createWalkIn(creds, req);
    expect(stub.requests.map((r) => JSON.parse(r.body).clientRequestId)).toEqual([KEY, KEY]);
  });

  it("makes exactly one call, even when it fails: it never retries by itself", async () => {
    stub.handle(() => ({ status: 503, body: { success: false, message: "down" } }));
    await expect(api.createWalkIn(creds, req)).rejects.toBeInstanceOf(EvSpotUnavailableError);
    expect(stub.requests).toHaveLength(1);
  });

  it.each([
    [409, "ALREADY_ACTIVE", "You already have a walk-in in progress. Finish or cancel it first."],
    [409, "IDEMPOTENCY_KEY_REUSED", "That request ID was already used for a different walk-in request. Start a new request."],
    [404, "NOT_FOUND", "Charging station not found."],
    [400, "VALIDATION", "This station has no charger for your car's connector."],
    [403, "ACCOUNT_BLOCKED", "Your account is blocked."],
    [429, "RATE_LIMITED", "Too many requests."],
  ])("turns %i %s into an EvSpotApiError with the server's own code and message", async (status, code, message) => {
    stub.handle(() => fail(status, code, message));
    await expect(api.createWalkIn(creds, req)).rejects.toMatchObject({ name: "EvSpotApiError", status, code, message });
  });

  it("turns 401 (expired session) into an EvSpotApiError with status 401", async () => {
    stub.handle(() => fail(401, "UNAUTHENTICATED", "Please sign in."));
    const e = await api.createWalkIn(creds, req).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EvSpotApiError);
    expect((e as EvSpotApiError).status).toBe(401);
  });

  it.each([500, 502, 503])("treats %i as unavailable (the outcome is not known)", async (status) => {
    stub.handle(() => ({ status, body: { success: false, message: "boom" } }));
    await expect(api.createWalkIn(creds, req)).rejects.toMatchObject({ name: "EvSpotUnavailableError", reason: "server_error", status });
  });

  it.each([
    ["not JSON", { status: 200, raw: "<html>gateway</html>" } satisfies StubReply],
    ["an empty body", { status: 201, raw: "" } satisfies StubReply],
    ["no data", { status: 201, body: { success: true, message: "ok" } } satisfies StubReply],
    ["a walk-in without replayed", ok({ walkIn: walkInDto() }, 201)],
    ["a walk-in missing its id", ok({ walkIn: walkInDto({ id: undefined }), replayed: false }, 201)],
    ["an id that is not an EV Spot id", ok({ walkIn: walkInDto({ id: "abc" }), replayed: false }, 201)],
    ["a status it does not know", ok({ walkIn: walkInDto({ status: "booked" }), replayed: false }, 201)],
    ["a walk-in under another key", ok({ walkIn: walkInDto({ clientRequestId: "another-key-0000000000" }), replayed: true }, 200)],
    ["a walk-in with no key at all", ok({ walkIn: walkInDto({ clientRequestId: undefined }), replayed: false }, 201)],
  ])("never reports success for %s: the outcome is treated as unknown", async (_name, reply) => {
    stub.handle(() => reply);
    await expect(api.createWalkIn(creds, req)).rejects.toBeInstanceOf(EvSpotUnavailableError);
  });

  it("refuses ids that are not EV Spot ids, and a malformed key, before sending anything", async () => {
    await expect(api.createWalkIn(creds, { ...req, stationId: "../admin" })).rejects.toThrow(/Not an EV Spot id/);
    await expect(api.createWalkIn(creds, { ...req, carId: `${CAR}&x=1` })).rejects.toThrow(/Not an EV Spot id/);
    for (const bad of ["short", "has spaces in it at all", "x".repeat(65), ""]) {
      await expect(api.createWalkIn(creds, { ...req, clientRequestId: bad })).rejects.toThrow(/Not a walk-in request key/);
    }
    expect(stub.requests).toHaveLength(0);
  });
});

describe("listWalkIns", () => {
  it("GETs the driver's walk-ins as the driver and returns them in the shape this service reads, ignoring other fields", async () => {
    stub.handle(() =>
      ok({ walkIns: [walkInDto({ energyKwh: 24, chargerId: "EVS-000900-C1" }), walkInDto({ id: "64b0000000000000000000a2", clientRequestId: undefined, status: "completed", active: false })] }),
    );
    const list = await api.listWalkIns(creds);
    expect(list.map((w) => [w.id, w.clientRequestId, w.status])).toEqual([
      ["64b0000000000000000000a1", KEY, "requested"],
      ["64b0000000000000000000a2", undefined, "completed"],
    ]);
    expect(list[0]).not.toHaveProperty("energyKwh");
    const r = stub.requests[0]!;
    expect([r.method, r.path]).toEqual(["GET", "/walk-ins"]);
    expect(r.headers).toMatchObject({ cookie: `ev_${DRIVER_ID}_access=${TOKEN}`, "x-session-role": DRIVER_ID });
  });

  it("refuses a walk-in status it does not know, and passes a 401 through", async () => {
    stub.handle(() => ok({ walkIns: [walkInDto({ status: "booked" })] }));
    await expect(api.listWalkIns(creds)).rejects.toBeInstanceOf(EvSpotUnavailableError);
    stub.handle(() => fail(401, "UNAUTHENTICATED", "Please sign in."));
    await expect(api.listWalkIns(creds)).rejects.toMatchObject({ name: "EvSpotApiError", status: 401 });
  });
});

describe("createWalkIn's own timeout", () => {
  it("gives the call WALK_IN_CREATE_TIMEOUT_MS, not the client's default (reads keep the default), and a timeout is unknown", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const fetchMock = vi.fn(async () => {
        throw new DOMException("t", "TimeoutError");
      });
      const timed = new EvSpotApi(new EvSpotClient("http://evspot.test", 1000, AGENT_KEY, fetchMock as unknown as typeof fetch));
      await timed.listWalkIns(creds).catch(() => undefined);
      await expect(timed.createWalkIn(creds, req)).rejects.toMatchObject({ name: "EvSpotUnavailableError", reason: "timeout" });
      expect(timeout.mock.calls.map((c) => c[0])).toEqual([1000, WALK_IN_CREATE_TIMEOUT_MS]);
    } finally {
      timeout.mockRestore();
    }
  });
});
