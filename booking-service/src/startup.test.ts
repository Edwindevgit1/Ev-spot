/*
 * Startup: the service takes requests only once the unique indexes that stop double bookings and repeated requests exist,
 * and it exits when they cannot be made. Next.js finishes `register()` before serving.
 */
import { describe, expect, it, vi } from "vitest";
import { setupIntegration } from "./test/integration";

const { app } = await setupIntegration("evspot_booking_startup_test");
const { start } = await import("./instrumentation.node");
const { createSchema, pool } = await import("./config/db");
const { WalkIn } = await import("./modules/walkin/models/walkIn.model");
const { Booking } = await import("./modules/booking/models/booking.model");
const { default: request } = await import("supertest");
Object.assign(process.env, { SWEEP_INTERVAL_MS: "0", SYNC_INTERVAL_MS: "0", NOTIFICATION_RELAY_INTERVAL_MS: "0" });

const KEY_INDEX = "walk_ins_request_key";
const dropTables = () => pool().query("DROP TABLE IF EXISTS bookings, booking_requests, walk_in_sessions, notification_outbox, booking_meta");
/** An index under the request-key index's own name, but not unique: what a manual change could have left. */
const plantConflictingIndex = async () => {
  await pool().query(`DROP INDEX ${KEY_INDEX}`);
  await pool().query(`CREATE INDEX ${KEY_INDEX} ON walk_in_sessions (id)`);
};

describe("the tables and indexes", () => {
  it("are made as required, keep indexes they do not know, and nothing changes when made again", async () => {
    await dropTables();
    await createSchema();
    await pool().query("CREATE INDEX kept_by_hand ON walk_in_sessions ((doc ->> 'stationCode'))");
    await createSchema();
    const first = (await WalkIn.indexNames()).sort();
    expect(first).toEqual(expect.arrayContaining(["kept_by_hand", "walk_ins_charger_key", KEY_INDEX]));
    await createSchema();
    expect((await WalkIn.indexNames()).sort()).toEqual(first);
  });

  it("never report success without the guarantee", async () => {
    await plantConflictingIndex();
    await expect(createSchema()).rejects.toThrow(KEY_INDEX);
    await pool().query(`DROP INDEX ${KEY_INDEX}`);
  });
});

describe("start()", () => {
  it("builds the indexes, and the service then answers as ready", async () => {
    await dropTables();
    await start();
    expect(await WalkIn.indexNames()).toContain(KEY_INDEX);
    expect(await Booking.indexNames()).toEqual(expect.arrayContaining(["bookings_request_key", "bookings_slot_key", "bookings_driver_hour_key"]));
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
