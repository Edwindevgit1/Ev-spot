import { describe, expect, it } from "vitest";
import { STATION_MESSAGES } from "@/constants/messages";
import { formatStationCode } from "@/models/station/station.model";
import { blockStationSchema, createStationSchema, reviewStationSchema, updateStationSchema } from "@/validations/station.validations";

const valid = { name: "Kochi Hub", address: "MG Road, Kochi", latitude: 9.93, longitude: 76.26, connectors: [{ type: "CCS2", powerKw: 60 }], providerType: "station_owner" };
const create = (body: Record<string, unknown>) => createStationSchema.safeParse({ body });

describe("station input validation", () => {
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
    expect(updateStationSchema.safeParse({ body: { tariffPaisePerKwh: 1500 } }).success).toBe(true);
    expect(updateStationSchema.safeParse({ body: { tariffPaisePerKwh: 5 } }).success).toBe(false);
  });

  it("makes the admin give a note to reject or ask for a correction, but not to approve", () => {
    const review = (body: object) => reviewStationSchema.safeParse({ body });
    expect(review({ decision: "approved" }).success).toBe(true);
    expect(review({ decision: "rejected" }).error?.issues[0]?.message).toBe(STATION_MESSAGES.NOTE_REQUIRED);
    expect(review({ decision: "needs_correction", note: "   " }).success).toBe(false);
    expect(review({ decision: "rejected", note: "Photos missing" }).success).toBe(true);
  });

  it("makes the admin give a reason to block", () => {
    expect(blockStationSchema.safeParse({ body: {} }).success).toBe(false);
    expect(blockStationSchema.safeParse({ body: { reason: "Fake listing" } }).success).toBe(true);
  });

  it("formats station codes as EVS-NNNNNN", () => {
    expect(formatStationCode(1)).toBe("EVS-000001");
    expect(formatStationCode(123_456)).toBe("EVS-123456");
  });
});
