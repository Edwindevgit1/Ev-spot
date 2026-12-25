/*
 * The admin dashboard: this service's own plan revenue and commission (real money apart from simulated and unclassified
 * money), put beside what the user, station and booking services report of theirs. Stand-ins answer for those three; what
 * each of them counts is tested there.
 */
import { createServer } from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { listen } from "./utils/fake-users";
import { setupIntegration } from "./utils/integration";
import { CommissionTransaction, RevenueEntry } from "./utils/payment-models";

const { EJSON } = mongoose.mongo.BSON;
const oid = () => new mongoose.Types.ObjectId();

/** Answers one operation as the station and booking services do, and notes what was asked. */
const state = { down: false, asked: [] as string[], stations: {} as object, sessions: {} as object };
const others = createServer((req, res) => {
  req.resume();
  if (state.down) return void res.writeHead(503).end();
  state.asked.push(req.url ?? "");
  const result = req.url === "/internal/station/stations.overview" ? state.stations : state.sessions;
  res.writeHead(200, { "content-type": "application/json" }).end(EJSON.stringify({ ok: true, result }, { relaxed: true }));
});
process.env.STATION_SERVICE_URL = process.env.BOOKING_SERVICE_URL = await listen(others);
afterAll(() => void others.close());

const { app, signedIn, createAccount } = await setupIntegration("evspot_payment_dashboard_test");

describe("admin dashboard", () => {
  it("is for admins only: a visitor gets 401, a driver and an owner get 403", async () => {
    expect((await request(app).get("/admin/dashboard")).status).toBe(401);
    expect((await (await signedIn()).agent.get("/admin/dashboard")).status).toBe(403);
    expect((await (await signedIn({ role: "owner", subscribed: false })).agent.get("/admin/dashboard")).status).toBe(403);
  });

  it("puts every service's figures together, with live money apart from simulated and unclassified money", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const driver = await createAccount({ name: "Asha" });
    const owner = await createAccount({ role: "owner", name: "Ravi", subscribed: false });
    const now = new Date();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);

    state.stations = {
      approved: 3,
      pending: [{ _id: oid(), name: "Waiting Hub", code: "EVS-2", ownerId: new mongoose.Types.ObjectId(owner.id), createdAt: now }],
      reviewed: [{ name: "Approved Hub", code: "EVS-1", ownerId: new mongoose.Types.ObjectId(owner.id), reviewStatus: "needs_correction", reviewedAt: now }],
    };
    state.sessions = {
      totalBookings: 4,
      activeSessions: 2,
      completedSessions: 1,
      refundedPaise: 500,
      daily: [{ day: today, count: 4 }],
      pendingDriverEnergy: { count: 1, paise: 22_000 },
      pendingOwnerPayouts: { count: 1, paise: 1500 },
      pendingDriverRefunds: { count: 1, paise: 1000 },
      recent: [{ _id: oid(), userId: new mongoose.Types.ObjectId(driver.id), stationName: "Approved Hub", carLabel: "Nexon", status: "ongoing", amountPaise: 1000, createdAt: now }],
    };

    const revenue = (amountPaise: number, kind: string, mode?: string) => ({
      paymentId: oid(),
      ownerId: new mongoose.Types.ObjectId(owner.id),
      subscriptionId: oid(),
      kind,
      planType: "fixed",
      amountPaise,
      createdAt: now,
      ...(mode ? { mode } : {}),
    });
    await RevenueEntry.collection.insertMany([revenue(150_000, "initial", "live"), revenue(999_000, "renewal", "simulated"), revenue(777, "renewal")]);
    const commission = (commissionPaise: number, mode: string) => ({ bookingId: oid(), ownerId: new mongoose.Types.ObjectId(owner.id), commissionPaise, mode, createdAt: now });
    await CommissionTransaction.collection.insertMany([commission(4_200, "live"), commission(8_000, "simulated")]);

    const body = (await admin.get("/admin/dashboard").expect(200)).body.data;
    expect(state.asked.sort()).toEqual(["/internal/booking/dashboard.figures", "/internal/station/stations.overview"]);
    expect(body.metrics).toMatchObject({ approvedStations: 3, totalBookings: 4, activeChargingSessions: 2 });
    expect(body.metrics.totalUsers).toBeGreaterThanOrEqual(1);
    expect(body.metrics.newUsersLast7Days).toBe(body.metrics.totalUsers);
    expect(body.revenue).toEqual({
      platformRevenuePaise: 154_200,
      subscriptionRevenuePaise: 150_000,
      subscriptionPaymentCount: 1,
      commissionRevenuePaise: 4_200,
      commissionCount: 1,
      simulated: { subscriptionRevenuePaise: 999_000, commissionRevenuePaise: 8_000 },
      unclassified: { subscriptionRevenuePaise: 777, commissionRevenuePaise: 0 },
      refundsToDriversPaise: 500,
      completedChargingSessions: 1,
    });
    expect(body.pending).toEqual({ driverEnergyDue: { count: 1, paise: 22_000 }, ownerPayouts: { count: 1, paise: 1500 }, driverRefunds: { count: 1, paise: 1000 } });
    expect(body.activity.day).toHaveLength(30);
    expect(body.activity.week).toHaveLength(12);
    expect(body.activity.month).toHaveLength(12);
    expect(body.activity.day.at(-1)).toEqual({ start: today, bookings: 4, subscriptionRevenuePaise: 150_000, commissionRevenuePaise: 4_200 });
    expect(body.recent.bookings).toEqual([expect.objectContaining({ driverName: "Asha", stationName: "Approved Hub", status: "ongoing", createdAt: now.toISOString() })]);
    expect(body.recent.pendingStations).toEqual([expect.objectContaining({ name: "Waiting Hub", ownerName: "Ravi" })]);
    expect(body.recent.users.map((u: { id: string }) => u.id)).toContain(driver.id);
    expect(body.recent.activities.map((a: { title: string }) => a.title)).toEqual(
      expect.arrayContaining(["Fixed plan started", "Fixed plan renewed", "Commission recorded", "Approved Hub sent back for correction"]),
    );
  });

  it("answers 503, not wrong figures, when a service it asks is down", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    state.down = true;
    const res = await admin.get("/admin/dashboard");
    state.down = false;
    expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
  });
});
