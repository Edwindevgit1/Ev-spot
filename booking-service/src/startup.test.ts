/*
 * Startup: the service takes requests only once the unique indexes that stop double bookings and repeated requests exist
 * exactly as required, and it exits when they cannot be made. Next.js finishes `register()` before serving.
 */
import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration } from "./test/integration";

const { app } = await setupIntegration("evspot_booking_startup_test");
const { start } = await import("./instrumentation.node");
const { ensureWalkInIndexes, isRequestKeyIndex, WalkIn } = await import("./modules/walkin/models/walkIn.model");
const { Booking } = await import("./modules/booking/models/booking.model");
const { default: request } = await import("supertest");
Object.assign(process.env, { SWEEP_INTERVAL_MS: "0", SYNC_INTERVAL_MS: "0", NOTIFICATION_RELAY_INTERVAL_MS: "0" });

const KEY_INDEX = "userId_1_clientRequestId_1";
type Index = Parameters<typeof isRequestKeyIndex>[0] & { name?: string };
const walkInIndexes = async () => (await WalkIn.collection.indexes()) as Index[];
/** An index under the request-key index's own name, but not unique: what a manual or older build could have left. */
const plantConflictingIndex = async () => {
  await mongoose.connection.dropDatabase();
  await WalkIn.collection.createIndex({ userId: 1, clientRequestId: 1 }, { name: KEY_INDEX });
};

describe("the walk-in index step", () => {
  it("builds the request-key index as required, keeps indexes it does not know, and changes nothing when run again", async () => {
    await mongoose.connection.dropDatabase();
    await WalkIn.collection.createIndex({ stationCode: 1 }, { name: "kept_by_hand" });
    await ensureWalkInIndexes();
    const first = (await walkInIndexes()).map((i) => i.name).sort();
    expect((await walkInIndexes()).some(isRequestKeyIndex)).toBe(true);
    expect(first).toEqual(expect.arrayContaining(["kept_by_hand", "stationId_1_chargerIndex_1", KEY_INDEX]));
    await ensureWalkInIndexes();
    expect((await walkInIndexes()).map((i) => i.name).sort()).toEqual(first);
  });

  it("never reports success without the guarantee", async () => {
    await plantConflictingIndex();
    await expect(ensureWalkInIndexes()).rejects.toThrow();
  });
});

describe("start()", () => {
  it("builds the indexes, and the service then answers as ready", async () => {
    await mongoose.connection.dropDatabase();
    await start();
    expect((await walkInIndexes()).some(isRequestKeyIndex)).toBe(true);
    expect((await Booking.collection.indexes()).map((i) => i.name)).toEqual(expect.arrayContaining([KEY_INDEX]));
    await request(app).get("/health").expect(200);
    await request(app).get("/ready").expect(200);
  });

  it("fails and exits with status 1 when an index cannot be made", async () => {
    await plantConflictingIndex();
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await expect(start()).rejects.toThrow();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    exit.mockRestore();
  });
});
