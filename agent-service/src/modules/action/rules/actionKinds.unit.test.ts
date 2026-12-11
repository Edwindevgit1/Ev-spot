import { describe, expect, it } from "vitest";
import { ACTION_KINDS } from "./actionState.js";
import { bookingResultSchema, hashActionParams, paramsAreCanonicalAndHashed, parseActionParams, parseActionResult, resultKindOf, walkInResultSchema } from "./actionKinds.js";
import { paramsHash as bookingHash, parseBookingParams } from "./bookingParams.js";
import { parseWalkInParams } from "./walkInParams.js";

const STATION = "665f1c2a9b1e4a0012345678";
const CAR = "664a0b1c2d3e4f5a6b7c8d9e";
const booking = { stationId: STATION, carId: CAR, chargerIndex: 1, startsAt: "2026-12-11T04:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 };
const walkIn = { stationId: STATION, carId: CAR };
/** The booking hash from before there was a second kind (the value bookingParams.unit.test.ts also pins for its own request). */
const BOOKING_HASH = parseBookingParams(booking).paramsHash;

describe("the two action kinds", () => {
  it("are booking and walk_in, and share one machine: there is no per-kind state list", () => {
    expect([...ACTION_KINDS]).toEqual(["booking", "walk_in"]);
  });

  it("each kind has its own strict params: the other kind's params are refused", () => {
    expect(parseActionParams("booking", booking).paramsHash).toBe(BOOKING_HASH);
    expect(parseActionParams("walk_in", walkIn).paramsHash).toBe(parseWalkInParams(walkIn).paramsHash);
    expect(() => parseActionParams("booking", walkIn)).toThrow(); // no slot, charger or battery levels
    expect(() => parseActionParams("walk_in", booking)).toThrow(); // a booking's fields are not a walk-in's
  });

  it("booking hashing is unchanged by the second kind", () => {
    expect(hashActionParams("booking", parseBookingParams(booking).params)).toBe(bookingHash(parseBookingParams(booking).params));
    expect(BOOKING_HASH).toBe(parseBookingParams({ ...booking, stationId: STATION.toUpperCase(), startsAt: "2026-12-11T10:00:00+05:30" }).paramsHash);
  });
});

describe("results", () => {
  const bookingResult = { bookingId: "b1", reference: "BKG-1", bookingStatus: "pending", bookedAt: new Date(), bookingFeePaise: 3000 };
  const walkInResult = { walkInId: "64b0000000000000000000a1", walkInStatus: "requested", requestedAt: new Date() };

  it("a booking result and a walk-in result are different, strict shapes", () => {
    expect(bookingResultSchema.safeParse(bookingResult).success).toBe(true);
    expect(walkInResultSchema.safeParse(walkInResult).success).toBe(true);
    expect(bookingResultSchema.safeParse(walkInResult).success).toBe(false);
    expect(walkInResultSchema.safeParse(bookingResult).success).toBe(false);
    expect(walkInResultSchema.safeParse({ ...walkInResult, bookingFeePaise: 0 }).success).toBe(false);
    expect(walkInResultSchema.safeParse({ ...walkInResult, walkInId: "not-an-id" }).success).toBe(false);
  });

  it("a result belongs to the kind of the id it carries, and one with neither is refused", () => {
    expect(resultKindOf(bookingResult)).toBe("booking");
    expect(resultKindOf(walkInResult)).toBe("walk_in");
    expect(() => resultKindOf({ reference: "x" })).toThrow();
    expect(() => parseActionResult("walk_in", bookingResult)).toThrow();
    expect(() => parseActionResult("booking", walkInResult)).toThrow();
    expect(parseActionResult("walk_in", walkInResult)).toEqual(walkInResult);
  });
});

describe("params as they are stored", () => {
  it("must be exactly the canonical params of the kind, with their own hash", () => {
    const b = parseBookingParams(booking);
    const w = parseWalkInParams(walkIn);
    expect(paramsAreCanonicalAndHashed("booking", b.params, b.paramsHash)).toBe(true);
    expect(paramsAreCanonicalAndHashed("walk_in", w.params, w.paramsHash)).toBe(true);
  });

  it.each([
    ["a hash of other params", "walk_in", walkIn, "a".repeat(64)],
    ["the hash of the other kind", "walk_in", walkIn, BOOKING_HASH],
    ["ids not in canonical (lower) case", "walk_in", { stationId: STATION.toUpperCase(), carId: CAR }, parseWalkInParams(walkIn).paramsHash],
    ["a walk-in carrying a booking's fields", "walk_in", { ...walkIn, chargerIndex: 0 }, parseWalkInParams(walkIn).paramsHash],
    ["a booking without its slot", "booking", walkIn, parseWalkInParams(walkIn).paramsHash],
    ["a slot time not in canonical form", "booking", { ...booking, startsAt: "2026-12-11T10:00:00+05:30" }, BOOKING_HASH],
    ["nothing", "walk_in", undefined, parseWalkInParams(walkIn).paramsHash],
  ] as const)("refuses %s", (_l, kind, params, hash) => {
    expect(paramsAreCanonicalAndHashed(kind, params, hash)).toBe(false);
  });
});
