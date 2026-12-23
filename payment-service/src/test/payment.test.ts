/*
 * What is this service's own, beside the plans themselves: its addresses, waiting for the older records, what the other
 * services may ask, and what happens when one of them is down.
 */
import mongoose from "mongoose";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { routePaths } from "./app";
import { objectId, setupIntegration, planData } from "./integration";

const { app, server, signedIn, internal } = await setupIntegration("evspot_payment_service_test");
const { RevenueEntry, CommissionTransaction } = await import("../models/payment.model");
const { SubscriptionPlan, OwnerSubscription } = planData();
const { NotificationOutbox } = await import("../models/notificationOutbox.model");
const { PaymentMeta } = await import("../models/paymentMeta.model");
const { getDependencies } = await import("../config/dependencies");

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(routePaths).toEqual([
      "/[...path]",
      "/admin/subscriptions/commissions",
      "/admin/subscriptions/payments",
      "/admin/subscriptions/revenue",
      "/health",
      "/internal/payment/[operation]",
      "/owner/subscription/commissions",
      "/owner/subscription/fixed/pay",
      "/owner/subscription/fixed/pay/wallet",
      "/owner/subscription/fixed/renew",
      "/owner/subscription/fixed/renew/wallet",
      "/owner/subscription/payments/[id]/test",
      "/owner/subscription/payments/[id]/verify",
      "/ready",
      "/webhooks/payments",
    ]);
  });

  it("lets only an owner, only an admin, or only a service in", async () => {
    const people = { user: await signedIn({ role: "user" }), owner: await signedIn({ role: "owner" }), admin: await signedIn({ role: "admin" }) };
    for (const path of routePaths.filter((p) => /^\/(owner|admin)\//.test(p))) {
      const role = path.startsWith("/owner/") ? "owner" : "admin";
      const url = path.replace("[id]", objectId());
      const method = /\/(commissions|revenue|payments)$/.test(path) ? "get" : "post";
      expect((await request(app)[method](url)).status, path).toBe(401);
      for (const [who, { agent }] of Object.entries(people)) if (who !== role) expect((await agent[method](url)).status, `${who} ${path}`).toBe(403);
    }
    expect((await internal("commission.findFor", [objectId()], "wrong")).status).toBe(401);
  });
});

describe("records from before this service", () => {
  beforeEach(async () => {
    // Each case starts as a new process on an empty database would.
    await PaymentMeta.deleteMany({});
    (getDependencies().importGate as unknown as { _ready: boolean })._ready = false;
    Object.assign(server, { olderRecords: 0, down: false, asked: 0 });
  });

  it("serves nothing, to anyone, while the server still holds some", async () => {
    server.olderRecords = 3;
    const { agent } = await signedIn({ role: "owner" });
    const res = await agent.get("/owner/subscription/commissions");
    expect([res.status, res.body.code]).toEqual([503, "NOT_IMPORTED"]);
    expect(await internal("commission.findFor", [objectId()])).toMatchObject({ status: 503, code: "NOT_IMPORTED" });
    // The gateway must send it again, not be told that it arrived.
    expect((await request(app).post("/webhooks/payments").send({ event: "payment.captured" })).status).toBe(503);
    expect(await getDependencies().importGate.isReady()).toBe(false);
  });

  it("serves nothing while it cannot ask, then asks once and never again", async () => {
    server.down = true;
    const { agent } = await signedIn({ role: "owner" });
    expect((await agent.get("/owner/subscription/commissions")).status).toBe(503);
    server.down = false;
    expect((await agent.get("/owner/subscription/commissions")).status).toBe(200);
    const { asked } = server;
    expect((await agent.get("/owner/subscription/commissions")).status).toBe(200);
    expect(server.asked).toBe(asked);
    expect(await getDependencies().importGate.isReady()).toBe(true);
  });
});

describe("what the other services ask", () => {
  it("answers only its own list", async () => {
    expect((await internal("commission.adjustForRefund", [])).status).toBe(404);
    expect((await internal("constructor", [])).status).toBe(404);
  });

  it("tells the subscription service what a plan's pages show of money, and gives a selection's payments up", async () => {
    const { agent, account } = await signedIn({ role: "owner", subscribed: false });
    await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: 50_000, version: 1 } }, { upsert: true });
    const subscriptionId = (await agent.post("/owner/subscription/select").send({ model: "fixed" })).body.data.subscription.id as string;
    const paymentId = (await agent.post("/owner/subscription/fixed/pay").send({ subscriptionId })).body.data.payment.id as string;

    expect((await internal("payments.view", [subscriptionId])).answer!.result).toMatchObject({ openPayment: { id: paymentId }, testPaymentsEnabled: true, paymentsConfigured: true });
    expect((await internal("payments.view", [null])).answer!.result).toMatchObject({ openPayment: null });
    expect((await internal("payments.list", [account.id])).answer!.result).toMatchObject([{ id: paymentId, status: "created" }]);

    await internal("payments.abandon", [subscriptionId, "Plan selection cancelled"]);
    expect((await internal("payments.view", [subscriptionId])).answer!.result).toMatchObject({ openPayment: null });
    expect((await internal("payments.list", [account.id])).answer!.result).toMatchObject([{ status: "failed" }]);
  });

  it("gives the admin's totals, and counts the plan records that moved while they are still here", async () => {
    await Promise.all([RevenueEntry.deleteMany({}), CommissionTransaction.deleteMany({})]);
    expect((await internal("figures.totals")).answer!.result).toMatchObject({ revenue: { live: { totalPaise: 0, count: 0 } }, commission: { live: { count: 0 } } });
    expect((await internal("plans.legacyCount")).answer!.result).toBe(0);
    const db = mongoose.connection.db!;
    await db.collection("subscription_plans").insertOne({ planType: "fixed" });
    await db.collection("owner_subscriptions").insertOne({});
    expect((await internal("plans.legacyCount")).answer!.result).toBe(2);
    await db.collection("subscription_plans").deleteMany({});
    await db.collection("owner_subscriptions").deleteMany({});
  });

  it("splits a session's money once, with ids that survive the call", async () => {
    const oid = () => new mongoose.Types.ObjectId();
    const ownerId = oid();
    await OwnerSubscription.create({ ownerId, planType: "commission", status: "active", pricing: { planVersion: 1, commissionPercent: 10 }, paymentStatus: "not_required" });
    const session = { _id: oid(), ownerId, stationId: oid(), userId: oid() };
    const first = (await internal("commission.split", [session, 50_000])).answer!.result;
    expect(first).toMatchObject({ netPaise: 45_000, alreadyProcessed: false });
    expect(first.record._id).toBeInstanceOf(mongoose.Types.ObjectId);
    expect((await internal("commission.split", [session, 50_000])).answer!.result).toMatchObject({ alreadyProcessed: true });
    await internal("commission.markCredited", [first.record._id, "line-1"]);
    expect((await internal("commission.findFor", [session._id])).answer!.result).toMatchObject({ settlement: "retained", ownerWalletTransactionId: "line-1" });
  });

  it("gives the dashboard its figures, by mode and by Indian day", async () => {
    await Promise.all([RevenueEntry.deleteMany({}), CommissionTransaction.deleteMany({})]);
    const oid = () => new mongoose.Types.ObjectId();
    const row = (amountPaise: number, at: string, mode?: string) => ({
      ownerId: oid(),
      subscriptionId: oid(),
      paymentId: oid(),
      planType: "fixed",
      kind: "initial",
      amountPaise,
      createdAt: new Date(at),
      ...(mode ? { mode } : {}),
    });
    // 19:00 UTC on the 1st is already the 2nd in India.
    await RevenueEntry.collection.insertMany([row(100, "2026-03-01T10:00:00Z", "live"), row(200, "2026-03-01T19:00:00Z", "live"), row(400, "2026-03-01T10:00:00Z")]);
    const byMode = (await internal("figures.revenueByMode")).answer!.result as { mode: string | null }[];
    expect(byMode.sort((a, b) => String(a.mode).localeCompare(String(b.mode)))).toEqual([
      { mode: "live", amountPaise: 300, count: 2 },
      { mode: null, amountPaise: 400, count: 1 },
    ]);
    const daily = (await internal("figures.dailyRevenue", [new Date("2026-02-01T00:00:00Z")])).answer!.result as object[];
    expect(daily).toContainEqual({ day: "2026-03-02", mode: "live", amountPaise: 200, count: 1 });
    expect((await internal("figures.recentRevenue", [2])).answer!.result).toMatchObject([{ amountPaise: 200 }, { amountPaise: expect.any(Number) }]);
    expect((await internal("figures.commissionByMode")).answer!.result).toEqual([]);
  });
});

describe("when another service is down", () => {
  it("a plan is not paid without the wallet: 503, and the attempt stays open to be finished", async () => {
    await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: 50_000, version: 1 } }, { upsert: true });
    const { agent } = await signedIn({ role: "owner", subscribed: false });
    const selected = await agent.post("/owner/subscription/select").send({ model: "fixed" });
    const res = await agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: selected.body.data.subscription.id });
    expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    expect((await agent.get("/owner/subscription/current")).body.data.active).toBeNull();
  });

  it("a notice waits in the outbox for the notification service", async () => {
    const account = { id: objectId() };
    await getDependencies().notifications.notify(account.id, "Plan active", "Your fixed plan is paid.");
    const waiting = await NotificationOutbox.find({ userId: account.id });
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting[0]!.deliveredAt).toBeUndefined();
  });
});
