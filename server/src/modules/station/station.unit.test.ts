/*
 * Unit tests for finding stations: the map's bounding box and route queries, distances, the "nearest chargers for my
 * car" search, what a driver is allowed to see, and station input validation. No database.
 * The approved-stations-in-a-box query against a real database is in station.test.ts.
 */
import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { MAP_MESSAGES, STATION_MESSAGES } from "../../shared/constants/messages.js";
import { CarService, distanceKm } from "../car/services/car.service.js";
import { parseRouteQuery } from "../map/validations/map.validations.js";
import { toPublicStationDTO } from "./mappers/station.mapper.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH, formatStationCode } from "./models/station.model.js";
import { approvedInBoxSchema, createStationSchema, parseBbox, reviewStationSchema, updateStationSchema } from "./validations/station.validations.js";

const KOCHI = { lat: 9.9312, lng: 76.2673 };
const ALUVA = { lat: 10.1076, lng: 76.3516 };
const TRIVANDRUM = { lat: 8.5241, lng: 76.9366 };

describe("parseBbox: the map's visible area (west,south,east,north)", () => {
  it("reads four coordinates", () => {
    expect(parseBbox({ bbox: "76.1,9.8,76.5,10.2" })).toEqual({ west: 76.1, south: 9.8, east: 76.5, north: 10.2 });
  });

  it("allows a box that crosses the date line (west greater than east)", () => {
    expect(parseBbox({ bbox: "179.5,-10,-179.5,10" })).toEqual({ west: 179.5, south: -10, east: -179.5, north: 10 });
  });

  it.each([
    ["missing", undefined],
    ["three numbers", "76.1,9.8,76.5"],
    ["not numbers", "a,b,c,d"],
    ["upside down (south above north)", "76.1,10.2,76.5,9.8"],
    ["latitude past the pole", "76.1,-91,76.5,10"],
    ["longitude past 180", "-181,9.8,76.5,10.2"],
    ["an injection attempt", "76.1,9.8,76.5,10.2;drop"],
  ])("rejects a box that is %s", (_label, bbox) => {
    const result = approvedInBoxSchema.safeParse({ query: { bbox } });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(MAP_MESSAGES.BBOX_INVALID);
  });
});

describe("parseRouteQuery: driving directions between two points", () => {
  it("reads lat,lng pairs", () => {
    expect(parseRouteQuery({ from: "9.93,76.26", to: "10.1,76.35" })).toEqual({ from: [9.93, 76.26], to: [10.1, 76.35], mode: "driving" });
  });

  it("reads walking when asked, and refuses an unknown mode", () => {
    expect(parseRouteQuery({ from: "9.93,76.26", to: "10.1,76.35", mode: "walking" })).toMatchObject({ mode: "walking" });
    expect(() => parseRouteQuery({ from: "9.93,76.26", to: "10.1,76.35", mode: "cycling" })).toThrow();
  });

  it.each([["91,76"], ["9.93,181"], ["9.93"], ["north,east"]])("rejects %j", (bad) => {
    expect(() => parseRouteQuery({ from: bad, to: "10.1,76.35" })).toThrow();
  });
});

describe("distanceKm: straight-line distance", () => {
  it("is zero between a point and itself", () => {
    expect(distanceKm(KOCHI.lat, KOCHI.lng, KOCHI.lat, KOCHI.lng)).toBe(0);
  });

  it("matches known distances to within a kilometre", () => {
    expect(distanceKm(KOCHI.lat, KOCHI.lng, ALUVA.lat, ALUVA.lng)).toBeCloseTo(21.6, 0);
    expect(distanceKm(KOCHI.lat, KOCHI.lng, TRIVANDRUM.lat, TRIVANDRUM.lng)).toBeCloseTo(171.5, -1);
  });

  it("is the same in both directions", () => {
    expect(distanceKm(KOCHI.lat, KOCHI.lng, ALUVA.lat, ALUVA.lng)).toBeCloseTo(distanceKm(ALUVA.lat, ALUVA.lng, KOCHI.lat, KOCHI.lng), 10);
  });

  it("handles antipodal points without NaN", () => {
    expect(distanceKm(0, 0, 0, 180)).toBeCloseTo(20_015, -1);
  });
});

describe("CarService.nearbyStations: chargers that fit my car, nearest first", () => {
  const station = (name: string, at: { lat: number; lng: number }, connectors: { type: string; powerKw?: number }[]) => ({
    _id: new mongoose.Types.ObjectId(),
    name,
    latitude: at.lat,
    longitude: at.lng,
    connectors,
  });

  function make(stations: ReturnType<typeof station>[], car: { connectorType: string } | null = { connectorType: "CCS2" }) {
    const cars = { findOwned: vi.fn().mockResolvedValue(car) };
    const stationsWithConnector = vi.fn().mockResolvedValue(stations);
    return { service: new CarService(cars as never, stationsWithConnector), stationsWithConnector };
  }

  it("says whether the list was cut at the limit, so nobody presents the nearest 20 as the whole network", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => station(`S${i}`, { lat: KOCHI.lat + i / 100, lng: KOCHI.lng }, [{ type: "CCS2" }]));
    const all = await make(many(20)).service.nearbyStationsWithScope("u1", "c1", KOCHI.lat, KOCHI.lng);
    expect([all.stations.length, all.limit, all.truncated]).toEqual([20, 20, false]);
    const cut = await make(many(21)).service.nearbyStationsWithScope("u1", "c1", KOCHI.lat, KOCHI.lng);
    expect([cut.stations.length, cut.limit, cut.truncated]).toEqual([20, 20, true]);
    expect(cut.stations.at(-1)!.station.name).toBe("S19"); // the farthest one is the one left out
  });

  it("asks only for stations with the car's connector, and sorts them by distance", async () => {
    const { service, stationsWithConnector } = make([station("Trivandrum", TRIVANDRUM, [{ type: "CCS2" }]), station("Aluva", ALUVA, [{ type: "CCS2" }]), station("Kochi", KOCHI, [{ type: "CCS2" }])]);

    const result = await service.nearbyStations("u1", "c1", KOCHI.lat, KOCHI.lng);

    expect(stationsWithConnector).toHaveBeenCalledWith("CCS2");
    expect(result.map((r) => r.station.name)).toEqual(["Kochi", "Aluva", "Trivandrum"]);
  });

  it("reports the fastest matching connector's power, ignoring other connector types", async () => {
    const { service } = make([
      station("Mixed", ALUVA, [
        { type: "CCS2", powerKw: 30 },
        { type: "Type 2", powerKw: 350 },
        { type: "CCS2", powerKw: 60 },
      ]),
    ]);
    const [only] = await service.nearbyStations("u1", "c1", KOCHI.lat, KOCHI.lng);
    expect(only?.connectorPowerKw).toBe(60);
  });

  it("leaves the power out when no matching connector states it", async () => {
    const { service } = make([station("Unknown power", ALUVA, [{ type: "CCS2" }])]);
    const [only] = await service.nearbyStations("u1", "c1", KOCHI.lat, KOCHI.lng);
    expect(only).not.toHaveProperty("connectorPowerKw");
  });

  it("returns at most the 20 nearest", async () => {
    const many = Array.from({ length: 30 }, (_, i) => station(`S${i}`, { lat: KOCHI.lat + i * 0.01, lng: KOCHI.lng }, [{ type: "CCS2" }]));
    const { service } = make(many);
    const result = await service.nearbyStations("u1", "c1", KOCHI.lat, KOCHI.lng);
    expect(result).toHaveLength(20);
    expect(result.at(-1)?.station.name).toBe("S19");
  });

  it("answers 404 for a car the driver does not own, without searching", async () => {
    const { service, stationsWithConnector } = make([], null);
    await expect(service.nearbyStations("u1", "c1", KOCHI.lat, KOCHI.lng)).rejects.toMatchObject({ statusCode: 404 });
    expect(stationsWithConnector).not.toHaveBeenCalled();
  });
});

describe("toPublicStationDTO: what a driver sees on the map", () => {
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    code: "EVS-000042",
    ownerId: new mongoose.Types.ObjectId(),
    name: "Kochi Hub",
    address: "MG Road, Kochi",
    latitude: KOCHI.lat,
    longitude: KOCHI.lng,
    connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }],
    status: "available",
    reviewStatus: "approved",
    reviewNote: "internal note",
    blockReason: "",
    providerType: "station_owner",
  };

  it("leaves out the owner and the review details", () => {
    const dto = toPublicStationDTO(doc as never);
    expect(Object.keys(dto).sort()).toEqual(["address", "code", "connectors", "id", "latitude", "longitude", "name", "status", "tariffPaisePerKwh"]);
    expect(JSON.stringify(dto)).not.toContain(doc.ownerId.toString());
    expect(JSON.stringify(dto)).not.toContain("internal note");
  });

  it("charges the default tariff for a station saved before tariffs existed, and omits unknown power", () => {
    const dto = toPublicStationDTO(doc as never);
    expect(dto.tariffPaisePerKwh).toBe(DEFAULT_TARIFF_PAISE_PER_KWH);
    expect(dto.connectors).toEqual([{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }]);
  });
});

describe("station input validation", () => {
  const valid = { name: "Kochi Hub", address: "MG Road, Kochi", latitude: KOCHI.lat, longitude: KOCHI.lng, connectors: [{ type: "CCS2", powerKw: 60 }], providerType: "station_owner" };
  const create = (body: Record<string, unknown>) => createStationSchema.safeParse({ body });

  it("accepts a complete station", () => {
    expect(create(valid).success).toBe(true);
  });

  it.each([
    ["no connectors", { connectors: [] }],
    ["more than 6 connectors", { connectors: Array.from({ length: 7 }, () => ({ type: "CCS2" })) }],
    ["an unknown connector", { connectors: [{ type: "USB-C" }] }],
    ["a 600 kW charger", { connectors: [{ type: "CCS2", powerKw: 600 }] }],
    ["a tariff below ₹1", { tariffPaisePerKwh: 99 }],
    ["a tariff above ₹100", { tariffPaisePerKwh: 10_001 }],
    ["a fractional tariff", { tariffPaisePerKwh: 1200.5 }],
    ["a latitude off the map", { latitude: 95 }],
    ["an owner trying to set suspended", { status: "suspended" }],
    ["an owner trying to approve their own station", { reviewStatus: "approved" }],
  ])("rejects %s", (_label, change) => {
    expect(create({ ...valid, ...change }).success).toBe(false);
  });

  it("lets an edit send only the fields that change, and still checks them", () => {
    expect(updateStationSchema.safeParse({ params: { id: "x" }, body: { tariffPaisePerKwh: 1500 } }).success).toBe(true);
    expect(updateStationSchema.safeParse({ params: { id: "x" }, body: { tariffPaisePerKwh: 5 } }).success).toBe(false);
  });

  it("makes the admin give a note to reject or ask for a correction, but not to approve", () => {
    const review = (body: object) => reviewStationSchema.safeParse({ params: { id: "x" }, body });
    expect(review({ decision: "approved" }).success).toBe(true);
    expect(review({ decision: "rejected" }).error?.issues[0]?.message).toBe(STATION_MESSAGES.NOTE_REQUIRED);
    expect(review({ decision: "needs_correction", note: "   " }).success).toBe(false);
    expect(review({ decision: "rejected", note: "Photos missing" }).success).toBe(true);
  });

  it("formats station codes as EVS-NNNNNN", () => {
    expect(formatStationCode(1)).toBe("EVS-000001");
    expect(formatStationCode(123_456)).toBe("EVS-123456");
  });
});
