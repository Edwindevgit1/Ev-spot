/*
 * Integration tests for the admin dashboard: the real app over HTTP (Supertest) against a throwaway MongoDB. Every figure
 * is checked against records written here, and simulated or unclassified money is shown apart from real money.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, createAccount, signedIn, payment } = await setupIntegration("evspot_admin_dashboard_test");
const { Booking } = await import("../booking/models/booking.model.js");
const { WalkIn } = await import("../walkin/models/walkIn.model.js");
const { Station } = await import("../station/models/station.model.js");
const { User } = await import("../auth/models/user/user.model.js");
// Plans and commission are in the payment service.
const { CommissionTransaction, RevenueEntry } = payment.models;

const now = () => new Date();

describe("admin dashboard", () => {
  it("is for admins only: a visitor gets 401, a driver and an owner get 403", async () => {
    expect((await request(app).get("/admin/dashboard")).status).toBe(401);
    const { agent: driver } = await signedIn();
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await driver.get("/admin/dashboard")).status).toBe(403);
    expect((await owner.get("/admin/dashboard")).status).toBe(403);
  });

  it("reports the real figures, with live money apart from simulated and unclassified money", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    const driverTwo = await createAccount();
    const owner = await createAccount({ role: "owner", ownerStatus: "approved" });
    await createAccount({ role: "owner", ownerStatus: "pending" });

    const subscriptionId = new mongoose.Types.ObjectId();
    const stationId = new mongoose.Types.ObjectId();
    const station = { ownerId: owner.id, address: "Marine Drive", providerType: "station_owner" as const, connectors: [{ type: "CCS2" as const, powerKw: 50 }] };
    await Station.create({ ...station, code: "EVS-DASH-1", name: "Approved Hub", latitude: 9.98, longitude: 76.28, reviewStatus: "approved" });
    await Station.create({ ...station, code: "EVS-DASH-2", name: "Waiting Hub", latitude: 9.99, longitude: 76.29, reviewStatus: "pending" });

    // Bookings: one charging now, one completed (refunded in part, owner payout still due), one awaiting the driver's payment,
    // and one cancelled with a refund still owed.
    const bookingBase = {
      stationId,
      carId: new mongoose.Types.ObjectId(),
      stationName: "Approved Hub",
      carLabel: "Nexon",
      startsAt: now(),
      endsAt: now(),
      energyKwh: 10,
      paymentStatus: "paid",
      createdAt: now(),
    };
    await Booking.collection.insertMany([
      { ...bookingBase, _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(driver.id), status: "ongoing", amountPaise: 1000 },
      {
        ...bookingBase,
        _id: new mongoose.Types.ObjectId(),
        userId: new mongoose.Types.ObjectId(driver.id),
        status: "completed",
        amountPaise: 2000,
        refundedPaise: 500,
        payout: { state: "pending", grossPaise: 1800, netPaise: 1500 },
      },
      { ...bookingBase, _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(driverTwo.id), status: "awaiting_payment", amountPaise: 300, energyDuePaise: 22_000 },
      {
        ...bookingBase,
        _id: new mongoose.Types.ObjectId(),
        userId: new mongoose.Types.ObjectId(driverTwo.id),
        status: "cancelled",
        amountPaise: 500,
        closureRefund: { state: "pending", amountPaise: 1000, note: "test" },
      },
    ]);
    // Walk-ins: one charging now, one completed.
    await WalkIn.collection.insertMany([
      { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(driver.id), stationId, carId: new mongoose.Types.ObjectId(), status: "charging", consumedPaise: 0, createdAt: now() },
      {
        _id: new mongoose.Types.ObjectId(),
        userId: new mongoose.Types.ObjectId(driver.id),
        stationId,
        carId: new mongoose.Types.ObjectId(),
        status: "completed",
        consumedPaise: 800,
        createdAt: now(),
      },
    ]);

    // Subscription money: real, pretend, and one record with no mode.
    await RevenueEntry.create({ paymentId: new mongoose.Types.ObjectId(), ownerId: owner.id, subscriptionId, kind: "initial", planType: "fixed", amountPaise: 150_000, mode: "live" });
    await RevenueEntry.create({ paymentId: new mongoose.Types.ObjectId(), ownerId: owner.id, subscriptionId, kind: "renewal", planType: "fixed", amountPaise: 999_000, mode: "simulated" });
    await RevenueEntry.create({ paymentId: new mongoose.Types.ObjectId(), ownerId: owner.id, subscriptionId, kind: "renewal", planType: "fixed", amountPaise: 777 });
    // Commission: real and pretend.
    const commission = {
      ownerId: owner.id,
      subscriptionId,
      stationId,
      driverId: driver.id,
      grossPaise: 10_000,
      commissionPercent: 10,
      originalCommissionPaise: 1000,
      ownerNetPaise: 9000,
      status: "accrued" as const,
      settlement: "retained" as const,
    };
    await CommissionTransaction.create({ ...commission, bookingId: new mongoose.Types.ObjectId(), commissionPaise: 4_200, mode: "live" });
    await CommissionTransaction.create({ ...commission, bookingId: new mongoose.Types.ObjectId(), commissionPaise: 8_000, mode: "simulated" });

    const body = (await admin.get("/admin/dashboard").expect(200)).body.data;

    expect(body.metrics).toEqual({
      totalUsers: await User.countDocuments({ role: "user" }),
      totalOwners: await User.countDocuments({ role: "owner" }),
      approvedStations: 1,
      totalBookings: 4,
      activeChargingSessions: 2,
      newUsersLast7Days: expect.any(Number),
    });
    expect(body.metrics.totalOwners).toBeGreaterThanOrEqual(2);

    expect(body.revenue).toEqual({
      platformRevenuePaise: 154_200,
      subscriptionRevenuePaise: 150_000,
      subscriptionPaymentCount: 1,
      commissionRevenuePaise: 4_200,
      commissionCount: 1,
      simulated: { subscriptionRevenuePaise: 999_000, commissionRevenuePaise: 8_000 },
      unclassified: { subscriptionRevenuePaise: 777, commissionRevenuePaise: 0 },
      refundsToDriversPaise: 500,
      completedChargingSessions: 2,
    });

    expect(body.pending).toEqual({
      driverEnergyDue: { count: 1, paise: 22_000 },
      ownerPayouts: { count: 1, paise: 1500 },
      driverRefunds: { count: 1, paise: 1000 },
    });
  });

  it("gives the activity series for the last 30 days, 12 weeks and 12 months, with the new figures in them", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const body = (await admin.get("/admin/dashboard").expect(200)).body.data;

    expect(body.activity.day).toHaveLength(30);
    expect(body.activity.week).toHaveLength(12);
    expect(body.activity.month).toHaveLength(12);
    // Everything above was created today, so it is in the last day, the last week and the last month.
    const sum = (points: { bookings: number }[]) => points.reduce((t, p) => t + p.bookings, 0);
    expect(sum(body.activity.day)).toBe(4);
    expect(body.activity.day.at(-1).bookings).toBe(4);
    expect(body.activity.month.at(-1).subscriptionRevenuePaise).toBe(150_000);
    expect(body.activity.month.at(-1).commissionRevenuePaise).toBe(4_200);
    expect(sum(body.activity.week)).toBe(4);
  });

  it("lists the recent bookings, users, pending stations and platform activity", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const body = (await admin.get("/admin/dashboard").expect(200)).body.data;

    expect(body.recent.bookings).toHaveLength(4);
    expect(body.recent.bookings.every((b: { driverName: string | null }) => typeof b.driverName === "string" || b.driverName === null)).toBe(true);
    expect(body.recent.users.every((u: { role: string }) => u.role === "user" || u.role === "owner")).toBe(true);
    expect(body.recent.pendingStations).toEqual([expect.objectContaining({ name: "Waiting Hub", code: "EVS-DASH-2", ownerName: expect.any(String) })]);
    const kinds = body.recent.activities.map((a: { kind: string }) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["subscription_payment", "commission"]));
    expect(body.recent.activities.length).toBeLessThanOrEqual(10);
  });
});
