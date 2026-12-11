import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../test/stubServer.js";
import { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotUnavailableError } from "./errors.js";
import { EvSpotApi } from "./evspot.api.js";
import { EvSpotClient } from "./evspot.client.js";

const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);
const CAR = "64b0000000000000000000c1";
const S1 = "64b0000000000000000000d1";
const json = (data: unknown) => new Response(JSON.stringify({ success: true, message: "ok", data }), { status: 200 });

const apiReturning = (data: unknown) => {
  const fetchMock = vi.fn(async (_u: URL, _i: RequestInit) => json(data));
  return { api: new EvSpotApi(new EvSpotClient("http://evspot.test", 1000, "k".repeat(40), fetchMock as unknown as typeof fetch)), fetchMock };
};
const urlOf = (m: ReturnType<typeof apiReturning>["fetchMock"]) => String(m.mock.calls[0]![0]);

describe("EvSpotApi: the endpoints and shapes the tools rely on", () => {
  it("lists the driver's cars", async () => {
    const { api, fetchMock } = apiReturning({ cars: [{ id: CAR, nickname: "Nexon", connectorType: "CCS2", batteryKwh: 40 }] });
    expect(await api.listCars(creds)).toEqual([{ id: CAR, nickname: "Nexon", connectorType: "CCS2", batteryKwh: 40 }]);
    expect(urlOf(fetchMock)).toBe("http://evspot.test/cars");
    expect(fetchMock.mock.calls[0]![1].headers).toMatchObject({ "x-evspot-agent-key": "k".repeat(40), "x-session-role": DRIVER_ID });
  });

  it("asks for nearby compatible stations of the car", async () => {
    const { api, fetchMock } = apiReturning({ limit: 20, truncated: true, stations: [] });
    expect(await api.nearbyStations(creds, CAR, { lat: 9.98, lng: 76.28 })).toEqual({ limit: 20, truncated: true, stations: [] });
    expect(urlOf(fetchMock)).toBe(`http://evspot.test/cars/${CAR}/nearby-stations?lat=9.98&lng=76.28`);
  });

  it("asks for availability of several stations, with the car", async () => {
    const { api, fetchMock } = apiReturning({ checkedAt: "x", physicalAvailability: "not_verified", notice: "n", stations: [], unavailableStationIds: [] });
    await api.chargerAvailability(creds, [S1, CAR], CAR);
    expect(urlOf(fetchMock)).toBe(`http://evspot.test/map/stations/availability?ids=${S1}%2C${CAR}&carId=${CAR}`);
  });

  it("asks for one day's slots", async () => {
    const { api, fetchMock } = apiReturning({ stationId: S1, date: "2026-12-24", timeZone: "Asia/Kolkata", slotMinutes: 60, checkedAt: "x", chargers: [] });
    await api.bookingSlots(creds, { stationId: S1, carId: CAR, date: "2026-12-24", chargerIndex: 2 });
    expect(urlOf(fetchMock)).toBe(`http://evspot.test/bookings/slots?stationId=${S1}&carId=${CAR}&date=2026-12-24&chargerIndex=2`);
  });

  it("asks for a driving route and keeps only its distance and time", async () => {
    const { api, fetchMock } = apiReturning({ path: [[1, 2]], distanceMeters: 1000, durationSeconds: 120 });
    expect(await api.drivingRoute(creds, { lat: 9.98, lng: 76.28 }, { lat: 10, lng: 76.3 })).toEqual({ distanceMeters: 1000, durationSeconds: 120 });
    expect(urlOf(fetchMock)).toBe("http://evspot.test/map/route?from=9.98%2C76.28&to=10%2C76.3&mode=driving");
  });

  it("treats an answer in another shape as the server being unavailable, never as data", async () => {
    const { api } = apiReturning({ checkedAt: "x", physicalAvailability: "verified", notice: "n", stations: [], unavailableStationIds: [] });
    await expect(api.chargerAvailability(creds, [S1])).rejects.toBeInstanceOf(EvSpotUnavailableError);
    const bad = apiReturning({ cars: [{ id: CAR }] });
    await expect(bad.api.listCars(creds)).rejects.toBeInstanceOf(EvSpotUnavailableError);
    // A nearby answer that does not say whether it was cut short is not trusted either.
    await expect(apiReturning({ stations: [] }).api.nearbyStations(creds, CAR, { lat: 1, lng: 1 })).rejects.toBeInstanceOf(EvSpotUnavailableError);
  });

  it("refuses ids that are not EV Spot ids before calling (no path or query injection)", async () => {
    const { api, fetchMock } = apiReturning({ stations: [] });
    await expect(api.nearbyStations(creds, "../admin", { lat: 1, lng: 1 })).rejects.toThrow(/Not an EV Spot id/);
    await expect(api.chargerAvailability(creds, [`${S1}&carId=x`])).rejects.toThrow(/Not an EV Spot id/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
