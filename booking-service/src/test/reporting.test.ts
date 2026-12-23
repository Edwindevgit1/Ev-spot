/* What an admin and the payment service read of bookings and walk-ins. */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, createAccount, signedIn } = await setupIntegration("evspot_booking_reporting_test");
const { Booking } = await import("../modules/booking/models/booking.model");
const { WalkIn } = await import("../modules/walkin/models/walkIn.model");

const { EJSON } = mongoose.mongo.BSON;
const KEY = "evspot-development-internal-service-key-not-for-production";
const ask = async (operation: string, ...args: unknown[]) => {
  const res = await request(app)
    .post(`/internal/booking/${operation}`)
    .set("x-evspot-service-key", KEY)
    .set("content-type", "application/json")
    .send(EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true }));
  expect(res.status).toBe(200);
  return (EJSON.parse(res.text, { relaxed: true }) as { result: any }).result;
};

/** A record as stored, without the rules a real one is made by: only the reads are tested here. */
const booking = (over: Record<string, unknown> = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  userId: new mongoose.Types.ObjectId(),
  stationId: new mongoose.Types.ObjectId(),
  stationName: "Hub",
  carLabel: "Nexon",
  startsAt: new Date("2030-03-01T04:30:00Z"),
  endsAt: new Date("2030-03-01T05:30:00Z"),
  status: "completed",
  amountPaise: 3000,
  refundedPaise: 0,
  issues: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe("an admin reading one driver's bookings", () => {
  it("lists them, is for admins only, and 404s for an account that does not exist", async () => {
    const driver = await createAccount();
    await Booking.collection.insertOne(booking({ userId: new mongoose.Types.ObjectId(driver.id) }));
    const admin = await signedIn({ role: "admin" });
    const res = await admin.agent.get(`/admin/users/${driver.id}/bookings`).expect(200);
    expect(res.body.data.bookings).toEqual([expect.objectContaining({ stationName: "Hub", status: "completed" })]);
    await admin.agent.get("/admin/users/64b7f0c2a1b2c3d4e5f6a7b8/bookings").expect(404);
    await admin.agent.get("/admin/users/nope/bookings").expect(404);
    await (await signedIn()).agent.get(`/admin/users/${driver.id}/bookings`).expect(403);
  });
});

describe("what the payment service reads", () => {
  it("is for services only, from a fixed list", async () => {
    expect((await request(app).post("/internal/booking/records.bookings").send({})).status).toBe(401);
    expect((await request(app).post("/internal/booking/records.drop").set("x-evspot-service-key", KEY).send({})).status).toBe(404);
  });

  it("adds up the dashboard's figures over bookings and walk-ins", async () => {
    await Booking.collection.deleteMany({});
    await WalkIn.collection.deleteMany({});
    await Booking.collection.insertMany([
      booking({ status: "ongoing", createdAt: new Date("2030-01-01T20:00:00Z") }),
      booking({ status: "completed", refundedPaise: 500, payout: { state: "pending", grossPaise: 900, netPaise: 800 } }),
      booking({ status: "awaiting_payment", energyDuePaise: 400 }),
      booking({ status: "cancelled", closureRefund: { state: "pending", amountPaise: 70 }, refundObligation: { state: "pending", amountPaise: 30 } }),
    ]);
    await WalkIn.collection.insertMany([
      { userId: new mongoose.Types.ObjectId(), status: "charging" },
      { userId: new mongoose.Types.ObjectId(), status: "completed", payout: { state: "pending", grossPaise: 100 } },
      { userId: new mongoose.Types.ObjectId(), status: "awaiting_payment", consumedPaise: 250, payment: { amountPaise: 300 } },
    ]);
    const figures = await ask("dashboard.figures", new Date("2029-01-01T00:00:00Z"), 2);
    expect(figures).toMatchObject({
      totalBookings: 4,
      activeSessions: 2,
      completedSessions: 2,
      refundedPaise: 500,
      pendingDriverEnergy: { count: 2, paise: 700 },
      pendingOwnerPayouts: { count: 2, paise: 900 },
      pendingDriverRefunds: { count: 2, paise: 100 },
    });
    // 20:00 UTC is already the next day in India.
    expect(figures.daily).toContainEqual({ day: "2030-01-02", count: 1 });
    expect(figures.recent).toHaveLength(2);
    expect(figures.recent[0].userId).toBeInstanceOf(mongoose.mongo.ObjectId);
  });

  it("hands over the records in pages, without the tombstones of refused requests", async () => {
    await Booking.collection.deleteMany({});
    const rows = [booking(), booking(), booking()];
    await Booking.collection.insertMany([...rows, { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId() }]);
    const first = await ask("records.bookings", null, 2);
    const rest = await ask("records.bookings", first[1]._id, 2);
    expect([...first, ...rest].map((r: { _id: unknown }) => String(r._id))).toEqual(rows.map((r) => String(r._id)));
    expect(first[0]).not.toHaveProperty("stationName");
    expect(await ask("records.count")).toBeGreaterThanOrEqual(4);
  });
});
