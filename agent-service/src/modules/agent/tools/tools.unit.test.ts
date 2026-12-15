import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../../test/stubServer.js";
import { DriverSession } from "../../auth/session/DriverSession.js";
import { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";
import type { ChargerAvailability, IEvSpotApi, NearbyStation, StationAvailability, Vehicle } from "../../evspot/evspot.api.js";
import { createDriverTools } from "./index.js";
import type { ToolContext } from "./types.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const CAR = "64b0000000000000000000c1";
const S1 = "64b0000000000000000000d1";
const S2 = "64b0000000000000000000d2";
const S3 = "64b0000000000000000000d3";
const S4 = "64b0000000000000000000d4";

const car: Vehicle = { id: CAR, nickname: "Nexon", registrationNumber: "KL-07-AB-1", batteryKwh: 40, connectorType: "CCS2" };
const nearbyOf = (id: string, km: number): NearbyStation => ({
  station: {
    id,
    code: `EVS-${id.slice(-2)}`,
    name: `Hub ${id.slice(-2)}`,
    address: "Kochi",
    latitude: 9.9 + km / 100,
    longitude: 76.2,
    connectors: [{ type: "CCS2", powerKw: 50 }],
    tariffPaisePerKwh: 999999,
    status: "available",
  },
  distanceKm: km,
  connectorPowerKw: 50,
});
const availOf = (id: string, tariff: number, status: "available" | "busy" | "offline", chargers: { powerKw?: number; fits: boolean; occ: "free" | "in_use" | "reserved" }[]): StationAvailability => ({
  stationId: id,
  name: `Hub ${id.slice(-2)}`,
  tariffPaisePerKwh: tariff,
  ownerReportedStatus: status,
  chargers: chargers.map((c, i) => ({
    chargerIndex: i,
    chargerId: `EVS-${id.slice(-2)}-C${i + 1}`,
    connectorType: c.fits ? "CCS2" : "Type 2",
    ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}),
    current: "DC",
    compatibleWithCar: c.fits,
    recordedOccupancy: c.occ,
  })),
  summary: {
    chargers: chargers.length,
    recordedFree: chargers.filter((c) => c.occ === "free").length,
    compatible: chargers.filter((c) => c.fits).length,
    recordedFreeCompatible: chargers.filter((c) => c.fits && c.occ === "free").length,
  },
});
/** The server's nearby answer: its limit, and whether it had more stations than it returned. */
const nearby = (stations: NearbyStation[], truncated = false) => ({ limit: 20, truncated, stations });
const availability = (stations: StationAvailability[], unavailable: string[] = []): ChargerAvailability => ({
  checkedAt: "2026-12-20T05:00:00.000Z",
  physicalAvailability: "not_verified",
  notice: "EV Spot has no live charger telemetry.",
  stations,
  unavailableStationIds: unavailable,
});

function fakeApi(over: Partial<Record<keyof IEvSpotApi, unknown>> = {}) {
  const api = {
    listCars: vi.fn(async () => [car]),
    nearbyStations: vi.fn(async () => nearby([nearbyOf(S1, 1.5), nearbyOf(S2, 3.0), nearbyOf(S3, 4.2)])),
    chargerAvailability: vi.fn(async () =>
      availability([
        availOf(S1, 1800, "available", [{ powerKw: 30, fits: true, occ: "in_use" }]),
        availOf(S2, 1200, "available", [
          { powerKw: 60, fits: true, occ: "free" },
          { powerKw: 22, fits: false, occ: "free" },
        ]),
        availOf(S3, 1000, "offline", [{ powerKw: 120, fits: true, occ: "free" }]),
      ]),
    ),
    bookingSlots: vi.fn(async (_c: unknown, q: { stationId: string; date: string }) => ({
      stationId: q.stationId,
      date: q.date,
      timeZone: "Asia/Kolkata",
      slotMinutes: 60,
      checkedAt: "x",
      chargers: [],
    })),
    drivingRoute: vi.fn(async () => ({ distanceMeters: 2345, durationSeconds: 421 })),
    ...over,
  };
  return { api: api as unknown as IEvSpotApi, mocks: api };
}

const driver = new DriverSession(DRIVER_ID, "user", "Asha", new UpstreamCredentials(DRIVER_ID, TOKEN));
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ driver, selectedCarId: CAR, location: { lat: 9.98, lng: 76.28 }, requestId: "rid-1", ...over });
const run = (api: IEvSpotApi, tool: string, args: unknown, c = ctx()) => createDriverTools(api, logger).execute(tool, args, c);
const data = (r: { ok: boolean }) => (r as unknown as { data: any }).data;

describe("get_selected_vehicle", () => {
  it("returns the selected car as the EV Spot server lists it, and what EV Spot does not record", async () => {
    const { api, mocks } = fakeApi();
    const r = await run(api, "get_selected_vehicle", {});
    expect(r.ok).toBe(true);
    expect(data(r)).toEqual({
      vehicle: { id: CAR, nickname: "Nexon", registrationNumber: "KL-07-AB-1", connectorType: "CCS2", batteryKwh: 40 },
      notRecordedByEvSpot: ["make", "model", "maximum charging power"],
    });
    expect(mocks.listCars).toHaveBeenCalledWith(driver.credentials, "rid-1");
  });

  it("asks for a selection when the web app sent none, listing the driver's cars", async () => {
    const r = await run(fakeApi().api, "get_selected_vehicle", {}, ctx({ selectedCarId: undefined }));
    expect(r).toMatchObject({ ok: false, error: { code: "VEHICLE_SELECTION_REQUIRED", details: { cars: [{ id: CAR, nickname: "Nexon" }] } } });
  });

  it("refuses a selected car the server does not list for this driver (a stale or forged id)", async () => {
    const r = await run(fakeApi().api, "get_selected_vehicle", {}, ctx({ selectedCarId: "64b0000000000000000000ff" }));
    expect(r).toMatchObject({ ok: false, error: { code: "VEHICLE_NOT_FOUND" } });
  });

  it("says so when the driver has no cars", async () => {
    const r = await run(fakeApi({ listCars: vi.fn(async () => []) }).api, "get_selected_vehicle", {});
    expect(r).toMatchObject({ ok: false, error: { code: "NO_VEHICLES" } });
  });
});

describe("find_compatible_stations", () => {
  it("uses the server's compatible list and availability, and ranks with the server's numbers only", async () => {
    const { api, mocks } = fakeApi();
    const r = await run(api, "find_compatible_stations", { sortBy: "cheapest" });
    expect(mocks.nearbyStations).toHaveBeenCalledWith(driver.credentials, CAR, { lat: 9.98, lng: 76.28 }, "rid-1");
    expect(mocks.chargerAvailability).toHaveBeenCalledWith(driver.credentials, [S1, S2, S3], CAR, "rid-1");
    const d = data(r);
    expect(d.stations.map((s: any) => [s.rank, s.stationId, s.tariffPaisePerKwh, s.straightLineKm, s.maxCompatiblePowerKw, s.likelyAvailable])).toEqual([
      [1, S3, 1000, 4.2, 120, false],
      [2, S2, 1200, 3.0, 60, true],
      [3, S1, 1800, 1.5, 30, false],
    ]);
    // The tariff comes from the availability answer (999999 in the nearby stub is never used), and so does the power:
    // the incompatible 22 kW Type 2 charger at S2 is ignored.
    expect(d.stations[0].drivingRoute).toEqual({ distanceKm: 2.3, durationMinutes: 8 });
    expect(d.availability).toEqual({ physicalAvailability: "not_verified", notice: "EV Spot has no live charger telemetry.", checkedAt: "2026-12-20T05:00:00.000Z" });
    expect(d.basis).toMatchObject({ origin: "driver_current_location", sortBy: "cheapest" });
  });

  it("nearest available compatible station differs from nearest compatible station", async () => {
    const { api } = fakeApi();
    expect(data(await run(api, "find_compatible_stations", { sortBy: "nearest", limit: 1 })).stations[0].stationId).toBe(S1);
    expect(data(await run(api, "find_compatible_stations", { sortBy: "nearest", onlyLikelyAvailable: true, limit: 1 })).stations[0].stationId).toBe(S2);
  });

  it("leaves out a station whose owner declined the driver's booking in this conversation, and names it", async () => {
    const { api } = fakeApi();
    const d = data(await run(api, "find_compatible_stations", { sortBy: "nearest", limit: 5 }, ctx({ declinedStationIds: [S1] })));
    expect(d.stations.map((s: any) => s.stationId)).not.toContain(S1);
    expect(d.stations.map((s: any) => s.stationId)).toContain(S2);
    expect(d.declined).toEqual([{ stationId: S1, name: "Hub d1" }]);
  });

  it("when every nearby station was declined, offers none and asks EV Spot for no availability", async () => {
    const { api, mocks } = fakeApi();
    const d = data(await run(api, "find_compatible_stations", { limit: 5 }, ctx({ declinedStationIds: [S1, S2, S3] })));
    expect(d.stations).toEqual([]);
    expect(d.declined.map((x: any) => x.stationId)).toEqual([S1, S2, S3]);
    expect(mocks.chargerAvailability).not.toHaveBeenCalled();
  });

  it("names a compatible station beyond the default radius, without checking its availability", async () => {
    const { api } = fakeApi({ nearbyStations: vi.fn(async () => nearby([nearbyOf(S1, 1.5), nearbyOf(S4, 160)])) });
    const d = data(await run(api, "find_compatible_stations", { limit: 5 }));
    expect(d.stations.map((s: any) => s.stationId)).toEqual([S1]);
    expect(d.beyondRadius).toEqual({ capKm: 150, stations: [{ name: "Hub d4", distanceKm: 160 }] });
  });

  it("names nothing beyond the radius when the driver asked for a distance", async () => {
    const { api } = fakeApi({ nearbyStations: vi.fn(async () => nearby([nearbyOf(S1, 1.5), nearbyOf(S4, 160)])) });
    expect(data(await run(api, "find_compatible_stations", { maxDistanceKm: 200, limit: 5 })).beyondRadius).toBeNull();
  });

  it("explains an unmet preference and shows the closest alternatives, with travel times", async () => {
    const { api } = fakeApi();
    const d = data(await run(api, "find_compatible_stations", { maxDistanceKm: 1, limit: 2 }));
    expect(d.stations).toEqual([]);
    expect(d.unmet.reasons).toEqual(["No compatible station is within 1 km. The nearest is 1.5 km away in a straight line."]);
    expect(d.unmet.alternatives.map((s: any) => s.stationId)).toEqual([S1, S2]);
    expect(d.unmet.alternatives[0].drivingRoute).toEqual({ distanceKm: 2.3, durationMinutes: 8 });
  });

  it("leaves the travel time empty when routing fails, never estimates it", async () => {
    const { api } = fakeApi({ drivingRoute: vi.fn(async () => Promise.reject(new Error("osrm down"))) });
    const d = data(await run(api, "find_compatible_stations", {}));
    expect(d.stations.every((s: any) => s.drivingRoute === null)).toBe(true);
  });

  it("drops a station that stopped being usable between the two server calls", async () => {
    const { api } = fakeApi({ chargerAvailability: vi.fn(async () => availability([availOf(S2, 1200, "available", [{ powerKw: 60, fits: true, occ: "free" }])], [S1, S3])) });
    const d = data(await run(api, "find_compatible_stations", { limit: 5 }));
    expect(d.stations.map((s: any) => s.stationId)).toEqual([S2]);
    expect(d.considered).toBe(1);
  });

  it("says plainly when no approved station anywhere fits the car", async () => {
    const { api, mocks } = fakeApi({ nearbyStations: vi.fn(async () => nearby([])) });
    const d = data(await run(api, "find_compatible_stations", {}));
    expect(d.stations).toEqual([]);
    // The server searches every station (it has no radius), so this is true of the whole network.
    expect(d.unmet.reasons).toEqual(["No approved EV Spot station has a CCS2 charger right now."]);
    expect(d.searchScope).toMatchObject({ stationsSearched: 0, networkWide: true });
    expect(mocks.chargerAvailability).not.toHaveBeenCalled();
  });

  it("needs the driver's location and a selected car before calling anything", async () => {
    const a = fakeApi();
    expect(await run(a.api, "find_compatible_stations", {}, ctx({ location: undefined }))).toMatchObject({ ok: false, error: { code: "LOCATION_REQUIRED" } });
    expect(await run(a.api, "find_compatible_stations", {}, ctx({ selectedCarId: undefined }))).toMatchObject({ ok: false, error: { code: "VEHICLE_SELECTION_REQUIRED" } });
    expect(a.mocks.nearbyStations).not.toHaveBeenCalled();
  });
});

describe("get_charger_availability", () => {
  it("returns the server's answer unchanged, with the selected car so it can mark which chargers fit", async () => {
    const { api, mocks } = fakeApi();
    const r = await run(api, "get_charger_availability", { stationIds: [S2.toUpperCase()] });
    expect(mocks.chargerAvailability).toHaveBeenCalledWith(driver.credentials, [S2], CAR, "rid-1");
    expect(data(r).physicalAvailability).toBe("not_verified");
    expect(data(r).notice).toBeTruthy();
  });

  it("works without a selected car (no compatibility marks then)", async () => {
    const { api, mocks } = fakeApi();
    await run(api, "get_charger_availability", { stationIds: [S2] }, ctx({ selectedCarId: undefined }));
    expect(mocks.chargerAvailability).toHaveBeenCalledWith(driver.credentials, [S2], undefined, "rid-1");
  });
});

describe("get_booking_slots", () => {
  it("passes today, tomorrow or a date to the server unchanged: the server resolves them on its own India-time clock", async () => {
    const { api, mocks } = fakeApi();
    await run(api, "get_booking_slots", { stationId: S2, date: "today" });
    await run(api, "get_booking_slots", { stationId: S2, date: "tomorrow", chargerIndex: 0 });
    await run(api, "get_booking_slots", { stationId: S2, date: "2026-12-30" });
    expect((mocks.bookingSlots as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => c[1])).toEqual([
      { stationId: S2, carId: CAR, date: "today" },
      { stationId: S2, carId: CAR, date: "tomorrow", chargerIndex: 0 },
      { stationId: S2, carId: CAR, date: "2026-12-30" },
    ]);
  });

  it("says the list is a snapshot that booking re-checks", async () => {
    const r = await run(fakeApi().api, "get_booking_slots", { stationId: S2, date: "today" });
    expect(data(r).note).toMatch(/Booking checks the slot again/);
  });

  it("needs a selected car", async () => {
    expect(await run(fakeApi().api, "get_booking_slots", { stationId: S2, date: "today" }, ctx({ selectedCarId: undefined }))).toMatchObject({
      ok: false,
      error: { code: "VEHICLE_SELECTION_REQUIRED" },
    });
  });
});

describe("find_compatible_stations: the server returns only the nearest stations, and the answer says so", () => {
  const truncatedApi = () => fakeApi({ nearbyStations: vi.fn(async () => nearby([nearbyOf(S1, 1.5), nearbyOf(S2, 3.0), nearbyOf(S3, 4.2)], true)) }).api;

  it("all compatible stations returned: the ranking holds for the whole network", async () => {
    const d = data(await run(fakeApi().api, "find_compatible_stations", { sortBy: "cheapest" }));
    expect(d.searchScope).toEqual({
      stationsSearched: 3,
      serverLimit: 20,
      truncated: false,
      searchedRadiusKm: null,
      distanceBasis: "straight_line",
      networkWide: true,
      note: "Searched all 3 compatible EV Spot stations.",
    });
  });

  it("list cut short: cheapest is only the cheapest of the searched set, and the note says so", async () => {
    const d = data(await run(truncatedApi(), "find_compatible_stations", { sortBy: "cheapest" }));
    expect(d.searchScope).toMatchObject({ stationsSearched: 3, truncated: true, searchedRadiusKm: 4.2, networkWide: false });
    expect(d.searchScope.note).toBe(
      "Searched only the 3 nearest compatible stations EV Spot returned (all within about 4.2 km). A station farther away could rank higher for this request, so these are the best of those 3, not necessarily of the whole network.",
    );
  });

  it("list cut short: the nearest stations are still the nearest in the whole network", async () => {
    const d = data(await run(truncatedApi(), "find_compatible_stations", { sortBy: "nearest", limit: 2 }));
    expect(d.searchScope.networkWide).toBe(true);
    expect(d.searchScope.note).toMatch(/hold for the whole network/);
  });

  it("list cut short: a filtered nearest search with fewer matches than asked for is not claimed network-wide", async () => {
    const d = data(await run(truncatedApi(), "find_compatible_stations", { sortBy: "nearest", onlyLikelyAvailable: true, limit: 3 }));
    expect(d.stations.map((s: any) => s.stationId)).toEqual([S2]);
    expect(d.searchScope.networkWide).toBe(false);
  });

  it("list cut short: a distance limit inside the searched radius covers every station that could qualify", async () => {
    const d = data(await run(truncatedApi(), "find_compatible_stations", { sortBy: "cheapest", maxDistanceKm: 4 }));
    expect(d.searchScope.networkWide).toBe(true);
  });

  it("list cut short: an unmet preference is explained for the searched set only", async () => {
    const d = data(await run(truncatedApi(), "find_compatible_stations", { minPowerKw: 200 }));
    expect(d.unmet.reasons).toEqual(["Among the 3 nearest compatible stations searched (all within about 4.2 km), there is no compatible charger of 200 kW or more. The fastest stated is 120 kW."]);
  });
});

describe("compare_stations", () => {
  it("compares only what can be compared, says why the rest cannot, and names the best by each measure", async () => {
    const { api } = fakeApi({
      chargerAvailability: vi.fn(async () =>
        availability(
          [
            availOf(S1, 1800, "available", [{ powerKw: 30, fits: true, occ: "free" }]),
            availOf(S2, 1200, "busy", [{ powerKw: 60, fits: true, occ: "free" }]),
            availOf(S4, 900, "available", [{ powerKw: 22, fits: false, occ: "free" }]),
          ],
          [S3],
        ),
      ),
      nearbyStations: vi.fn(async () => nearby([nearbyOf(S1, 1.5), nearbyOf(S2, 3.0)])),
    });
    const d = data(await run(api, "compare_stations", { stationIds: [S2, S1, S3, S4] }));
    expect(d.stations.map((s: any) => [s.stationId, s.comparable])).toEqual([
      [S2, true],
      [S1, true],
      [S3, false],
      [S4, false],
    ]);
    expect(d.stations[2].note).toBe("Not a station you can use right now.");
    expect(d.stations[3].note).toBe("Has no charger that fits your CCS2 car.");
    expect(d.best).toEqual({ nearest: S1, cheapest: S2, fastest: S2, nearestLikelyAvailable: S1 });
    expect(d.bestScope).toMatch(/compared stations only/);
    expect(d.stations[0].drivingRoute).toEqual({ distanceKm: 2.3, durationMinutes: 8 });
  });
});
