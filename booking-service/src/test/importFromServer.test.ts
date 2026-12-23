/*
 * Bringing bookings made before this service existed over from the old server's MongoDB database into PostgreSQL, and what follows: the driver
 * sees them, and only then are held booking fees swept.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { env, createAccount, signIn } = await setupIntegration("evspot_booking_import_test");
const { core } = await import("./core.setup");
const { importFromServer } = await import("../services/migration/importFromServer");
const { ImportGate } = await import("../services/migration/importGate");
const { Booking } = await import("../modules/booking/models/booking.model");
const { BookingRequest } = await import("../modules/booking/models/bookingRequest.model");
const { BookingMeta } = await import("../models/bookingMeta.model");

const id = () => new mongoose.Types.ObjectId();
const oldDb = () => core.mongoose.connection.db!;

function oldBooking(userId: mongoose.Types.ObjectId, over: Record<string, unknown> = {}) {
  const startsAt = new Date("2030-03-01T04:30:00Z");
  return {
    _id: id(),
    userId,
    stationId: id(),
    carId: id(),
    stationName: "Old Hub",
    carLabel: "Nexon",
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    chargerIndex: 0,
    holdsSlot: true,
    status: "confirmed",
    amountPaise: 3000,
    paymentStatus: "paid",
    refundedPaise: 0,
    issues: [],
    createdAt: new Date("2029-12-01T00:00:00Z"),
    updatedAt: new Date("2029-12-01T00:00:00Z"),
    ...over,
  };
}

describe("importing from the server's database", () => {
  it("only says what it would do until told to, then inserts what is missing, once", async () => {
    const account = await createAccount();
    const booking = oldBooking(new mongoose.Types.ObjectId(account.id));
    await oldDb().collection("bookings").insertOne(booking);
    await oldDb().collection("booking_requests").insertOne({ _id: id(), userId: booking.userId, clientRequestId: "import-key-000000001", bookingId: booking._id });
    // A copy of a booking this service made is not brought back.
    await oldDb()
      .collection("bookings")
      .insertOne(oldBooking(booking.userId, { mirrorVersion: 4, startsAt: new Date("2030-04-01T04:30:00Z") }));

    const dry = await importFromServer(oldDb(), { apply: false });
    expect(dry.map((r) => [r.collection, r.missing, r.inserted])).toEqual([
      ["bookings", 1, 0],
      ["booking_requests", 1, 0],
      ["walk_in_sessions", 0, 0],
    ]);
    expect(await Booking.countDocuments()).toBe(0);

    const done = await importFromServer(oldDb(), { apply: true });
    expect(done.map((r) => r.inserted)).toEqual([1, 1, 0]);
    expect((await importFromServer(oldDb(), { apply: true })).map((r) => r.missing)).toEqual([0, 0, 0]);

    const agent = await signIn(account);
    const listed = (await agent.get("/bookings").expect(200)).body.data.bookings as { id: string }[];
    expect(listed.map((b) => b.id)).toContain(booking._id.toString());

    // The dates and ids arrive as what they are.
    expect(await Booking.findById(booking._id)).toMatchObject({ startsAt: booking.startsAt, userId: expect.anything() });
    expect(await BookingRequest.countDocuments({ userId: booking.userId })).toBe(1);
    expect(env.DATABASE_URL).toContain("import");
  });

  it("holds back the sweep of booking fees until every older booking is here, unless there never were any", async () => {
    await BookingMeta.deleteMany({});
    expect(await new ImportGate(false).isReady()).toBe(false);
    await importFromServer(oldDb(), { apply: false });
    expect(await new ImportGate(false).isReady()).toBe(false);
    await importFromServer(oldDb(), { apply: true });
    expect(await new ImportGate(false).isReady()).toBe(true);

    await BookingMeta.deleteMany({});
    expect(await new ImportGate(true).isReady()).toBe(true);
    expect(await BookingMeta.findOne({})).toMatchObject({ source: "fresh" });
  });

  it("reports a record a unique index refuses, and carries on", async () => {
    const userId = id();
    const mine = oldBooking(userId, { startsAt: new Date("2030-05-01T04:30:00Z") });
    await Booking.collection.insertOne(mine);
    const clash = oldBooking(userId, { stationId: mine.stationId, startsAt: mine.startsAt });
    await oldDb().collection("bookings").insertOne(clash);
    await BookingMeta.deleteMany({});
    const [bookings] = await importFromServer(oldDb(), { apply: true });
    expect(bookings!.refused).toEqual([clash._id.toString()]);
    // A booking that is still missing may hold a fee.
    expect(await new ImportGate(false).isReady()).toBe(false);
  });
});
