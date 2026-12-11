import { describe, expect, it, vi } from "vitest";
import { DRIVER_ID, TOKEN } from "../../../test/stubServer.js";
import { availabilityFor, car, CAR_ID, driverSession, S1, S3 } from "../../../test/fakes.js";
import { EvSpotApiError } from "../../evspot/errors.js";
import { parseWalkInParams } from "../rules/walkInParams.js";
import { checkWalkIn, type WalkInProposalReads } from "./walkInCheck.js";

const driver = driverSession();
const params = (stationId = S3) => parseWalkInParams({ stationId, carId: CAR_ID }).params;
const reads = (over: Partial<Record<keyof WalkInProposalReads, ReturnType<typeof vi.fn>>> = {}) => ({
  listCars: vi.fn(async () => [car]),
  chargerAvailability: vi.fn(async (_c: unknown, ids: string[]) => availabilityFor(ids)),
  listWalkIns: vi.fn(async () => []),
  ...over,
});
const asReads = (r: ReturnType<typeof reads>) => r as unknown as WalkInProposalReads;
const NOW = new Date("2026-12-11T10:00:00.000Z");

describe("checkWalkIn", () => {
  it("reads EV Spot as the driver, with the request id, for exactly this station and car", async () => {
    const r = reads();
    await checkWalkIn(asReads(r), driver, params(), "rid-12345678", NOW);
    for (const m of [r.listCars, r.listWalkIns]) expect(m.mock.calls[0]![0]).toBe(driver.credentials);
    expect(r.chargerAvailability.mock.calls[0]).toEqual([driver.credentials, [S3], CAR_ID, "rid-12345678"]);
    expect(r.listCars.mock.calls[0]![1]).toBe("rid-12345678");
    expect(DRIVER_ID).toBeTruthy();
    expect(TOKEN).toBeTruthy();
  });

  it("returns only what EV Spot said, by connector, with no id, index or money", async () => {
    const d = await checkWalkIn(asReads(reads()), driver, params(S3), "r", NOW);
    expect(Object.keys(d).sort()).toEqual(["carConnectorType", "carLabel", "chargers", "checkedAt", "compatibleChargers", "ownerReportedStatus", "stationName", "tariffPaisePerKwh"]);
    expect(d).toMatchObject({ stationName: "Fort Kochi Fast", tariffPaisePerKwh: 1800, carLabel: "Nexon · KL-07-AB-1", carConnectorType: "CCS2" });
    expect(d.compatibleChargers.every((c) => Object.keys(c).every((k) => ["connectorType", "powerKw", "current", "recordedOccupancy"].includes(k)))).toBe(true);
  });

  it("counts only chargers that fit the car, and what is recorded free among them", async () => {
    const d = await checkWalkIn(asReads(reads()), driver, params("64b0000000000000000000d2"), "r", NOW);
    expect(d.chargers).toEqual({ total: 2, recordedFree: 2, compatible: 1, recordedFreeCompatible: 1 });
    expect(d.compatibleChargers).toHaveLength(1);
  });

  it("takes the time EV Spot read its records; the proposal's time only if that is unreadable", async () => {
    expect((await checkWalkIn(asReads(reads()), driver, params(), "r", NOW)).checkedAt.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    const bad = reads({ chargerAvailability: vi.fn(async (_c: unknown, ids: string[]) => ({ ...availabilityFor(ids), checkedAt: "not a time" })) });
    expect((await checkWalkIn(asReads(bad), driver, params(), "r", NOW)).checkedAt).toEqual(NOW);
  });

  it("a car the driver does not have, or without a battery size, is refused before the station is read", async () => {
    for (const cars of [[], [{ ...car, id: "64b0000000000000000000c9" }], [{ ...car, batteryKwh: undefined }]]) {
      const r = reads({ listCars: vi.fn(async () => cars) });
      await expect(checkWalkIn(asReads(r), driver, params(), "r", NOW)).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
      expect(r.chargerAvailability).not.toHaveBeenCalled();
      expect(r.listWalkIns).not.toHaveBeenCalled();
    }
  });

  it("a walk-in in progress is refused only after the station is known to be usable, and a finished one is ignored", async () => {
    const active = reads({
      listWalkIns: vi.fn(async () => [{ id: "64b0000000000000000000a1", active: true, status: "accepted", stationId: S1, stationName: "x", carLabel: "y", tariffPaisePerKwh: 1, requestedAt: "t" }]),
    });
    await expect(checkWalkIn(asReads(active), driver, params(), "r", NOW)).rejects.toMatchObject({ statusCode: 409, code: "ALREADY_ACTIVE" });
    // A station that is not usable is reported as such even for a driver who also has a walk-in.
    await expect(checkWalkIn(asReads(active), driver, params("64b0000000000000000000ff"), "r", NOW)).rejects.toMatchObject({ statusCode: 404 });
    const done = reads({
      listWalkIns: vi.fn(async () => [{ id: "64b0000000000000000000a1", active: false, status: "completed", stationId: S1, stationName: "x", carLabel: "y", tariffPaisePerKwh: 1, requestedAt: "t" }]),
    });
    await expect(checkWalkIn(asReads(done), driver, params(), "r", NOW)).resolves.toBeTruthy();
  });

  it("EV Spot's own errors pass through unchanged (the session, a limit, an outage)", async () => {
    const e = new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.");
    await expect(checkWalkIn(asReads(reads({ listCars: vi.fn(async () => Promise.reject(e)) })), driver, params(), "r", NOW)).rejects.toBe(e);
    await expect(checkWalkIn(asReads(reads({ listWalkIns: vi.fn(async () => Promise.reject(e)) })), driver, params(), "r", NOW)).rejects.toBe(e);
  });
});
