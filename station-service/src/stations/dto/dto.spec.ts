import type { Type } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { STATION_MESSAGES } from "../../constants/messages";
import type { AppError } from "../../utils/app-error";
import { AppValidationPipe } from "../../utils/app-validation.pipe";
import { formatStationCode } from "../domain/station";
import { BlockStationDto } from "./block-station.dto";
import { CreateStationDto } from "./create-station.dto";
import { ReviewStationDto } from "./review-station.dto";
import { UpdateStationDto } from "./update-station.dto";

const valid = { name: "Kochi Hub", address: "MG Road, Kochi", latitude: 9.93, longitude: 76.26, connectors: [{ type: "CCS2", powerKw: 60 }], providerType: "station_owner" };

/** What is wrong with the body, by field. Undefined when nothing is. */
const refused = async (type: Type, body: object): Promise<Record<string, string> | undefined> => {
  try {
    await new AppValidationPipe().transform(body, { type: "body", metatype: type });
    return undefined;
  } catch (e) {
    return (e as AppError).errors;
  }
};

describe("station input validation", () => {
  it("accepts a complete station", async () => {
    expect(await refused(CreateStationDto, valid)).toBeUndefined();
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
  ])("rejects %s", async (_label, change) => {
    expect(await refused(CreateStationDto, { ...valid, ...change })).toBeDefined();
  });

  it("lets an edit send only the fields that change, and still checks them", async () => {
    expect(await refused(UpdateStationDto, { tariffPaisePerKwh: 1500 })).toBeUndefined();
    expect(await refused(UpdateStationDto, { tariffPaisePerKwh: 5 })).toEqual({ tariffPaisePerKwh: STATION_MESSAGES.TARIFF_INVALID });
  });

  it("makes the admin give a note to reject or ask for a correction, but not to approve", async () => {
    const review = (body: object) => refused(ReviewStationDto, body);
    expect(await review({ decision: "approved" })).toBeUndefined();
    expect(await review({ decision: "rejected" })).toEqual({ note: STATION_MESSAGES.NOTE_REQUIRED });
    expect(await review({ decision: "needs_correction", note: "   " })).toEqual({ note: STATION_MESSAGES.NOTE_REQUIRED });
    expect(await review({ decision: "rejected", note: "Photos missing" })).toBeUndefined();
  });

  it("makes the admin give a reason to block", async () => {
    expect(await refused(BlockStationDto, {})).toEqual({ reason: STATION_MESSAGES.BLOCK_REASON_INVALID });
    expect(await refused(BlockStationDto, { reason: "Fake listing" })).toBeUndefined();
  });

  it("formats station codes as EVS-NNNNNN", () => {
    expect(formatStationCode(1)).toBe("EVS-000001");
    expect(formatStationCode(123_456)).toBe("EVS-123456");
  });
});
