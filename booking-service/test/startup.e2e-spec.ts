/*
 * Startup: the service takes requests only once the unique indexes that stop double bookings and repeated requests exist,
 * and it does not start when they cannot be made. Nest makes them before it listens; main.ts exits with 1 when that fails
 * (seen in test/production).
 */
import { afterEach, describe, expect, it } from "vitest";
import { setupIntegration } from "./utils/integration";

const { app } = await setupIntegration("evspot_booking_startup_test");
const { ConfigService } = await import("@nestjs/config");
const { DatabaseService } = await import("../src/database/database.service");
const { WalkIn, Booking } = await import("./utils/booking-models");
const { database } = await import("./utils/running");
const { default: request } = await import("supertest");

const KEY_INDEX = "walk_ins_request_key";
const dropTables = () => database().query("DROP TABLE IF EXISTS bookings, booking_requests, walk_in_sessions, notification_outbox, booking_meta");
/** An index under the request-key index's own name, but not unique: what a manual change could have left. */
const plantConflictingIndex = async () => {
  await database().query(`DROP INDEX ${KEY_INDEX}`);
  await database().query(`CREATE INDEX ${KEY_INDEX} ON walk_in_sessions (id)`);
};

describe("the tables and indexes", () => {
  it("are made as required, keep indexes they do not know, and nothing changes when made again", async () => {
    await dropTables();
    await database().createSchema();
    await database().query("CREATE INDEX kept_by_hand ON walk_in_sessions ((doc ->> 'stationCode'))");
    await database().createSchema();
    const first = (await WalkIn.indexNames()).sort();
    expect(first).toEqual(expect.arrayContaining(["kept_by_hand", "walk_ins_charger_key", KEY_INDEX]));
    await database().createSchema();
    expect((await WalkIn.indexNames()).sort()).toEqual(first);
  });

  it("never report success without the guarantee", async () => {
    await plantConflictingIndex();
    await expect(database().createSchema()).rejects.toThrow(KEY_INDEX);
    await database().query(`DROP INDEX ${KEY_INDEX}`);
  });
});

describe("starting", () => {
  /** The service's connection as another copy of it makes it, when Nest starts that copy. */
  const copies: InstanceType<typeof DatabaseService>[] = [];
  const startCopy = async () => {
    const copy = new DatabaseService(new ConfigService({ database: { url: process.env.DATABASE_URL } }));
    copies.push(copy);
    await copy.onModuleInit();
  };
  afterEach(async () => {
    for (const copy of copies.splice(0)) await copy.onApplicationShutdown();
  });

  it("builds the indexes, and the service then answers as ready", async () => {
    await dropTables();
    await startCopy();
    expect(await WalkIn.indexNames()).toContain(KEY_INDEX);
    expect(await Booking.indexNames()).toEqual(expect.arrayContaining(["bookings_request_key", "bookings_slot_key", "bookings_driver_hour_key"]));
    await request(app).get("/health").expect(200);
    await request(app).get("/ready").expect(200);
  });

  it("fails when an index cannot be made", async () => {
    await plantConflictingIndex();
    await expect(startCopy()).rejects.toThrow(KEY_INDEX);
  });
});
