import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { chargerStates } from "./rules/chargerState.js";

const station = {
  _id: new Types.ObjectId(),
  code: "EVS-000042",
  connectors: [{ type: "CCS2" as const, powerKw: 60 }, { type: "Type 2" as const, powerKw: 22 }, { type: "CCS2" as const }, { type: "GB/T" as const, powerKw: 7 }],
};

describe("chargerStates", () => {
  it("lists every charger with its id, connector, power and AC/DC, free when nothing is recorded", () => {
    const s = chargerStates(station, []);
    expect(s.map((c) => [c.chargerId, c.connectorType, c.powerKw, c.current, c.recordedOccupancy])).toEqual([
      ["EVS-000042-C1", "CCS2", 60, "DC", "free"],
      ["EVS-000042-C2", "Type 2", 22, "AC", "free"],
      ["EVS-000042-C3", "CCS2", undefined, "DC", "free"],
      ["EVS-000042-C4", "GB/T", 7, "AC", "free"],
    ]);
    expect(s[0]).not.toHaveProperty("compatibleWithCar");
    expect(s[0]).not.toHaveProperty("occupancyReason");
  });

  it("marks walk-in sessions and booked sessions in progress as in use, and a running booked slot as reserved", () => {
    const s = chargerStates(station, [
      { chargerIndex: 0, kind: "walk_in" },
      { chargerIndex: 1, kind: "booking_ongoing" },
      { chargerIndex: 2, kind: "booking_slot" },
    ]);
    expect(s.map((c) => [c.recordedOccupancy, c.occupancyReason])).toEqual([
      ["in_use", "walk_in_session"],
      ["in_use", "booking_in_progress"],
      ["reserved", "booking_slot_now"],
      ["free", undefined],
    ]);
  });

  it("a session in progress outranks a reserved slot on the same charger", () => {
    const [first] = chargerStates(station, [
      { chargerIndex: 0, kind: "booking_slot" },
      { chargerIndex: 0, kind: "walk_in" },
    ]);
    expect([first!.recordedOccupancy, first!.occupancyReason]).toEqual(["in_use", "walk_in_session"]);
  });

  it("ignores records without a charger (a walk-in not yet given one)", () => {
    expect(chargerStates(station, [{ kind: "walk_in" }]).every((c) => c.recordedOccupancy === "free")).toBe(true);
  });

  it("marks which chargers fit the car, by connector type only (the booking module's rule)", () => {
    expect(chargerStates(station, [], "CCS2").map((c) => c.compatibleWithCar)).toEqual([true, false, true, false]);
  });
});
