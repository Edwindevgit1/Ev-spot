/*
 * The tools over real HTTP: the real EV Spot client and API against a stub EV Spot server, as the agent will run them.
 * Checks what goes over the wire on every call: only the driver's access cookie, their session header and the agent
 * key; ids only in validated form; and the server's answers used as they are.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DRIVER_ID, REFRESH, startStubServer, type StubRequest, type StubServer, TOKEN } from "../../../test/stubServer.js";
import { DriverSession } from "../../auth/session/DriverSession.js";
import { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";
import { EvSpotApi } from "../../evspot/evspot.api.js";
import { EvSpotClient } from "../../evspot/evspot.client.js";
import { createDriverTools } from "./index.js";
import type { ToolContext } from "./types.js";

const KEY = "integration-agent-key-integration-agent-key";
const CAR = "64b0000000000000000000c1";
const S1 = "64b0000000000000000000d1";
const S2 = "64b0000000000000000000d2";
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const ok = (data: unknown) => ({ status: 200, body: { success: true, message: "ok", data } });

let evspot: StubServer;
const routes: Record<string, (r: StubRequest) => { status: number; body?: unknown }> = {
  "/cars": () => ok({ cars: [{ id: CAR, nickname: "Nexon", batteryKwh: 40, connectorType: "CCS2" }] }),
  [`/cars/${CAR}/nearby-stations`]: () =>
    ok({
      limit: 20,
      truncated: false,
      stations: [S1, S2].map((id, i) => ({
        station: {
          id,
          code: `EVS-00000${i + 1}`,
          name: `Hub ${i + 1}`,
          address: "Kochi",
          latitude: 9.98,
          longitude: 76.28,
          connectors: [{ type: "CCS2", powerKw: 50 }],
          tariffPaisePerKwh: 1500 - i * 300,
          status: "available",
        },
        distanceKm: 1 + i,
        connectorPowerKw: 50,
      })),
    }),
  "/map/stations/availability": () =>
    ok({
      checkedAt: "2026-12-20T05:00:00.000Z",
      physicalAvailability: "not_verified",
      notice: "EV Spot has no live charger telemetry.",
      stations: [S1, S2].map((id, i) => ({
        stationId: id,
        name: `Hub ${i + 1}`,
        tariffPaisePerKwh: 1500 - i * 300,
        ownerReportedStatus: "available",
        chargers: [{ chargerIndex: 0, chargerId: `EVS-00000${i + 1}-C1`, connectorType: "CCS2", powerKw: 50, current: "DC", compatibleWithCar: true, recordedOccupancy: i === 0 ? "in_use" : "free" }],
        summary: { chargers: 1, recordedFree: i, compatible: 1, recordedFreeCompatible: i },
      })),
      unavailableStationIds: [],
    }),
  "/map/route": () => ok({ path: [], distanceMeters: 3200, durationSeconds: 540 }),
  "/bookings/slots": () => ok({ stationId: S2, date: "2026-12-24", timeZone: "Asia/Kolkata", slotMinutes: 60, checkedAt: "x", chargers: [] }),
};

beforeAll(async () => {
  evspot = await startStubServer((r) => {
    const handler = routes[r.path.split("?")[0]!];
    return handler ? handler(r) : { status: 404, body: { success: false, message: "Not found.", code: "NOT_FOUND" } };
  });
});
afterAll(async () => {
  await evspot.close();
});
beforeEach(() => {
  evspot.requests.length = 0;
});

const tools = () => createDriverTools(new EvSpotApi(new EvSpotClient(evspot.url, 2000, KEY)), logger);
const ctx: ToolContext = {
  driver: new DriverSession(DRIVER_ID, "user", "Asha", new UpstreamCredentials(DRIVER_ID, TOKEN)),
  selectedCarId: CAR,
  location: { lat: 9.98, lng: 76.28 },
  requestId: "trace-tools-0001",
};

describe("driver tools against an EV Spot server over HTTP", () => {
  it("find_compatible_stations: cars, nearby, availability, then routes; each call carries only the driver's access cookie and the agent key", async () => {
    const r = await tools().execute("find_compatible_stations", { sortBy: "nearest", onlyLikelyAvailable: true }, ctx);
    expect(r.ok).toBe(true);
    const d = (r as { data: any }).data;
    expect(d.stations.map((s: any) => [s.stationId, s.likelyAvailable, s.drivingRoute])).toEqual([[S2, true, { distanceKm: 3.2, durationMinutes: 9 }]]);

    expect(evspot.requests.map((q) => q.path.split("?")[0])).toEqual(["/cars", `/cars/${CAR}/nearby-stations`, "/map/stations/availability", "/map/route"]);
    for (const q of evspot.requests) {
      expect(q.method).toBe("GET");
      expect(q.headers.cookie).toBe(`ev_${DRIVER_ID}_access=${TOKEN}`);
      expect(q.headers.cookie).not.toContain(REFRESH);
      expect(q.headers["x-session-role"]).toBe(DRIVER_ID);
      expect(q.headers["x-evspot-agent-key"]).toBe(KEY);
      expect(q.headers["x-request-id"]).toBe("trace-tools-0001");
    }
    expect(evspot.requests[2]!.path).toBe(`/map/stations/availability?ids=${S1}%2C${S2}&carId=${CAR}`);
  });

  it("get_booking_slots: one call for the car, one for the slots, nothing written", async () => {
    const r = await tools().execute("get_booking_slots", { stationId: S2, date: "2026-12-24", chargerIndex: 0 }, ctx);
    expect(r.ok).toBe(true);
    expect(evspot.requests.map((q) => [q.method, q.path])).toEqual([
      ["GET", "/cars"],
      ["GET", `/bookings/slots?stationId=${S2}&carId=${CAR}&date=2026-12-24&chargerIndex=0`],
    ]);
  });

  it("invalid arguments never reach the EV Spot server", async () => {
    const r = await tools().execute("get_booking_slots", { stationId: "../../admin", date: "2026-12-24" }, ctx);
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(evspot.requests).toHaveLength(0);
  });

  it("the server's refusal comes back with its own message", async () => {
    const saved = routes["/bookings/slots"]!;
    routes["/bookings/slots"] = () => ({ status: 400, body: { success: false, message: "This charger does not fit your car.", code: "VALIDATION" } });
    const r = await tools().execute("get_booking_slots", { stationId: S2, date: "2026-12-24", chargerIndex: 1 }, ctx);
    routes["/bookings/slots"] = saved;
    expect(r).toMatchObject({ ok: false, error: { code: "REJECTED_BY_EVSPOT", message: "This charger does not fit your car." } });
  });

  it("an expired session mid-turn is reported as such", async () => {
    const saved = routes["/cars"]!;
    routes["/cars"] = () => ({ status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } });
    const r = await tools().execute("get_selected_vehicle", {}, ctx);
    routes["/cars"] = saved;
    expect(r).toMatchObject({ ok: false, error: { code: "SESSION_EXPIRED" } });
  });

  it("an unreachable EV Spot server is reported, not guessed around", async () => {
    const down = createDriverTools(new EvSpotApi(new EvSpotClient("http://127.0.0.1:9", 500, KEY)), logger);
    expect(await down.execute("find_compatible_stations", {}, ctx)).toMatchObject({ ok: false, error: { code: "EVSPOT_UNAVAILABLE" } });
  });
});
