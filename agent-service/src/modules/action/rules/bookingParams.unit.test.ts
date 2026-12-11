import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { type BookingParams, canonicalJson, paramsHash, parseBookingParams } from "./bookingParams.js";

const base: BookingParams = {
  stationId: "665f1c2a9b1e4a0012345678",
  carId: "664a0b1c2d3e4f5a6b7c8d9e",
  chargerIndex: 1,
  startsAt: "2026-12-11T04:30:00.000Z",
  slotDate: "2026-12-11",
  socCurrent: 20,
  socTarget: 80,
};

describe("booking params validation", () => {
  it("accepts a valid request and returns it canonical, with its hash", () => {
    const { params, paramsHash: h } = parseBookingParams(base);
    expect(params).toEqual(base);
    expect(h).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    ["a station id that is not an id", { stationId: "station-1" }],
    ["a car id that is not an id", { carId: "665f1c2a9b1e4a001234567" }],
    ["a negative charger", { chargerIndex: -1 }],
    ["a charger above 20", { chargerIndex: 21 }],
    ["a fractional charger", { chargerIndex: 1.5 }],
    ["a start without a time zone", { startsAt: "2026-12-11T04:30:00" }],
    ["a start that is not a date", { startsAt: "tomorrow 10am" }],
    ["a slot date in another format", { slotDate: "11/12/2026" }],
    ["battery now above 99", { socCurrent: 100 }],
    ["battery now below 0", { socCurrent: -1 }],
    ["target above 100", { socTarget: 101 }],
    ["target equal to now", { socCurrent: 50, socTarget: 50 }],
    ["target below now", { socCurrent: 60, socTarget: 40 }],
    ["a missing field", { slotDate: undefined }],
    ["an unknown field (no price or user id can ride along)", { pricePaise: 1 }],
    ["a model-supplied driver id", { driverId: "665f1c2a9b1e4a0012345678" }],
  ])("refuses %s", (_label, change) => {
    expect(() => parseBookingParams({ ...base, ...change })).toThrow(ZodError);
  });
});

describe("canonical params hash", () => {
  const h = (p: Partial<BookingParams> & Record<string, unknown>) => parseBookingParams({ ...base, ...p }).paramsHash;

  it("is stable: a fixed request always hashes to the same value", () => {
    expect(canonicalJson(base)).toBe(
      '{"carId":"664a0b1c2d3e4f5a6b7c8d9e","chargerIndex":1,"slotDate":"2026-12-11","socCurrent":20,"socTarget":80,"startsAt":"2026-12-11T04:30:00.000Z","stationId":"665f1c2a9b1e4a0012345678"}',
    );
    expect(paramsHash(base)).toBe(paramsHash({ ...base }));
    // Pinned: a change to the canonical form would silently invalidate every stored proposal's hash.
    expect(paramsHash(base)).toBe("081fb949496f7ca40e7799ce85544d2aa508ed50a23070fc35bfd29e956c6c82");
  });

  it("does not depend on key order, id case or how the same instant is written", () => {
    const reordered = Object.fromEntries(Object.entries(base).reverse());
    expect(h(reordered)).toBe(h({}));
    expect(h({ stationId: base.stationId.toUpperCase(), carId: base.carId.toUpperCase() })).toBe(h({}));
    expect(h({ startsAt: "2026-12-11T10:00:00+05:30" })).toBe(h({}));
    expect(h({ startsAt: "2026-12-11T04:30:00Z" })).toBe(h({}));
  });

  it.each([
    ["station", { stationId: "665f1c2a9b1e4a0012345679" }],
    ["car", { carId: "664a0b1c2d3e4f5a6b7c8d9f" }],
    ["charger", { chargerIndex: 2 }],
    ["slot time", { startsAt: "2026-12-11T05:30:00.000Z" }],
    ["slot date", { slotDate: "2026-12-12" }],
    ["battery now", { socCurrent: 21 }],
    ["battery target", { socTarget: 81 }],
  ])("changes when the %s changes", (_label, change) => {
    expect(h(change)).not.toBe(h({}));
  });
});
