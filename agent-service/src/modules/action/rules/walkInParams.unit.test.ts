import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseBookingParams } from "./bookingParams.js";
import { canonicalWalkInParams, parseWalkInParams, walkInCanonicalJson, walkInParamsHash, walkInParamsSchema } from "./walkInParams.js";

const STATION = "665f1c2a9b1e4a0012345678";
const CAR = "664a0b1c2d3e4f5a6b7c8d9e";
const valid = { stationId: STATION, carId: CAR };
/** Written out independently of the implementation: the canonical form and its sha256. */
const GOLDEN_JSON = `{"carId":"${CAR}","stationId":"${STATION}"}`;
const GOLDEN_HASH = "4fff6f3eb631bc56b26d0a5404a94102d6b92c226517e0c127d5c1be7e249cec";

describe("walk-in params validation", () => {
  it("accepts a station and a car, and returns them canonical with their hash", () => {
    expect(parseWalkInParams(valid)).toEqual({ params: valid, paramsHash: GOLDEN_HASH });
  });

  it.each([
    ["no station", { carId: CAR }],
    ["no car", { stationId: STATION }],
    ["nothing", {}],
    ["a station that is not an id", { ...valid, stationId: "Marine Drive Hub" }],
    ["a car that is not an id", { ...valid, carId: "../cars" }],
    ["an id of the wrong length", { ...valid, stationId: STATION.slice(1) }],
    ["a number for an id", { ...valid, carId: 12 }],
    ["null", null],
    ["a string", "665f1c2a9b1e4a0012345678"],
  ])("refuses %s", (_l, input) => {
    expect(() => parseWalkInParams(input)).toThrow();
  });

  // Strict: nothing a walk-in does not have, and nothing that could name a different driver, is ever accepted.
  it.each([
    ["a driver id", { ...valid, driverId: "664a0b1c2d3e4f5a6b7c8d00" }],
    ["a user id", { ...valid, userId: "664a0b1c2d3e4f5a6b7c8d00" }],
    ["a charger index", { ...valid, chargerIndex: 0 }],
    ["a slot start", { ...valid, startsAt: "2026-12-11T04:30:00.000Z" }],
    ["a slot date", { ...valid, slotDate: "2026-12-11" }],
    ["battery levels", { ...valid, socCurrent: 20, socTarget: 80 }],
    ["a fee", { ...valid, bookingFeePaise: 3000 }],
    ["a tariff", { ...valid, tariffPaisePerKwh: 1200 }],
    ["an approval flag", { ...valid, approved: true }],
  ])("refuses %s: a walk-in has only a station and a car", (_l, input) => {
    expect(walkInParamsSchema.safeParse(input).success).toBe(false);
    expect(() => parseWalkInParams(input)).toThrow();
  });
});

describe("walk-in canonical params hash", () => {
  it("is stable: the canonical JSON is carId then stationId, no spaces, and its sha256 is a fixed value", () => {
    expect(walkInCanonicalJson(valid)).toBe(GOLDEN_JSON);
    expect(createHash("sha256").update(GOLDEN_JSON).digest("hex")).toBe(GOLDEN_HASH);
    expect(walkInParamsHash(valid)).toBe(GOLDEN_HASH);
  });

  it("does not depend on key order or id case: the same logical request is the same hash", () => {
    const same = [
      { carId: CAR, stationId: STATION },
      { stationId: STATION.toUpperCase(), carId: CAR },
      { stationId: STATION, carId: CAR.toUpperCase() },
      { carId: CAR.toUpperCase(), stationId: STATION.toUpperCase() },
    ];
    for (const input of same) expect(parseWalkInParams(input)).toEqual({ params: valid, paramsHash: GOLDEN_HASH });
    expect(canonicalWalkInParams({ stationId: STATION.toUpperCase(), carId: CAR.toUpperCase() })).toEqual(valid);
  });

  it("changes when the station changes, and when the car changes", () => {
    const hashes = new Set([
      walkInParamsHash(valid),
      walkInParamsHash({ ...valid, stationId: "665f1c2a9b1e4a0012345679" }),
      walkInParamsHash({ ...valid, carId: "664a0b1c2d3e4f5a6b7c8d9f" }),
      walkInParamsHash({ stationId: CAR, carId: STATION }), // swapped: still a different request
    ]);
    expect(hashes.size).toBe(4);
  });

  it("is a 64-character hex digest, and never the hash of a booking for the same station and car", () => {
    expect(GOLDEN_HASH).toMatch(/^[a-f0-9]{64}$/);
    const booking = parseBookingParams({ ...valid, chargerIndex: 0, startsAt: "2026-12-11T04:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 });
    expect(booking.paramsHash).not.toBe(GOLDEN_HASH);
  });
});
