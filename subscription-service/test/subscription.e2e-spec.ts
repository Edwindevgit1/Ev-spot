/* The plan pages over HTTP: prices, choosing, accepting, cancelling, the admin's views, and life without the payment service. */
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { routePaths } from "./utils/route-paths";
import { DAY, objectId, setupIntegration } from "./utils/integration";

const { app, nest, others, signedIn } = await setupIntegration("evspot_subscription_service_test");
const { OwnerSubscription, SubscriptionPlan } = await import("./utils/subscription-models");
const { NotificationOutbox } = await import("./utils/subscription-models");

const admin = () => signedIn({ role: "admin" }).agent;
const owner = () => signedIn({ role: "owner" });
const offer = async () => {
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: 50_000, version: 1 } }, { upsert: true });
  await SubscriptionPlan.updateOne({ planType: "commission" }, { $set: { enabled: true, commissionPercent: 10, version: 1 } }, { upsert: true });
};
const activeFixed = async (ownerId: string, days: number) =>
  await OwnerSubscription.create({
    ownerId,
    planType: "fixed",
    status: "active",
    pricing: { planVersion: 1, monthlyAmountPaise: 50_000 },
    paymentStatus: "paid",
    renewalStatus: "scheduled",
    startDate: new Date(Date.now() - DAY),
    expiryDate: new Date(Date.now() + days * DAY),
  });

beforeEach(async () => {
  await OwnerSubscription.deleteMany({});
  await offer();
  Object.assign(others, { paymentsDown: false, openPayment: null, history: [], calls: [] });
});

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(routePaths(nest)).toEqual([
      "/admin/owners/:id/subscription",
      "/admin/subscriptions/owners",
      "/admin/subscriptions/plans",
      "/admin/subscriptions/plans/:model",
      "/admin/subscriptions/plans/:model/enabled",
      "/admin/subscriptions/summary",
      "/health",
      "/internal/subscription/:operation",
      "/owner/subscription/cancel",
      "/owner/subscription/commission/accept",
      "/owner/subscription/current",
      "/owner/subscription/history",
      "/owner/subscription/plans",
      "/owner/subscription/select",
      "/ready",
    ]);
  });

  it("lets only an owner, or only an admin, in", async () => {
    const people = { user: signedIn({ role: "user" }), owner: owner(), admin: signedIn({ role: "admin" }) };
    for (const path of routePaths(nest).filter((p) => /^\/(owner|admin)\//.test(p))) {
      const role = path.startsWith("/owner/") ? "owner" : "admin";
      const url = path.replace(":id", objectId()).replace(":model", "fixed");
      const method = /\/(plans|current|history|owners|summary)$|\/owners\/:id\/subscription$/.test(path) ? "get" : path.endsWith("/enabled") ? "patch" : path.endsWith(":model") ? "put" : "post";
      expect((await request(app)[method](url)).status, path).toBe(401);
      for (const [who, { agent }] of Object.entries(people)) if (who !== role) expect((await agent[method](url)).status, `${who} ${path}`).toBe(403);
    }
  });
});

describe("the admin's plans", () => {
  it("are priced in rupees, kept in paise, versioned by price, and need a price to be on", async () => {
    await SubscriptionPlan.deleteMany({});
    const agent = admin();
    const start = (await agent.get("/admin/subscriptions/plans")).body.data.plans as { model: string; enabled: boolean }[];
    expect(start.map((p) => [p.model, p.enabled])).toEqual([
      ["commission", false],
      ["fixed", false],
    ]);
    expect((await agent.patch("/admin/subscriptions/plans/fixed/enabled").send({ enabled: true })).status).toBe(400);
    const priced = await agent.put("/admin/subscriptions/plans/fixed").send({ monthlyAmountRupees: 499.5, enabled: true });
    expect(priced.body.data.plan).toMatchObject({ monthlyAmountPaise: 49_950, enabled: true, version: 2 });
    expect((await agent.put("/admin/subscriptions/plans/fixed").send({ monthlyAmountRupees: 499.5 })).body.data.plan.version).toBe(2);
    expect((await agent.put("/admin/subscriptions/plans/commission").send({ monthlyAmountRupees: 10 })).status).toBe(400);
  });
});

describe("choosing a plan", () => {
  it("a fixed choice stays pending until paid, with the payment service's open payment beside it", async () => {
    const { agent } = owner();
    const selected = await agent.post("/owner/subscription/select").send({ model: "fixed" });
    expect([selected.status, selected.body.data.subscription.status]).toEqual([201, "pending"]);
    others.openPayment = { id: "p1", status: "created" };
    const current = (await agent.get("/owner/subscription/current")).body.data;
    expect(current).toMatchObject({ active: null, openPayment: { id: "p1" }, testPaymentsEnabled: true, access: { showOnMap: false } });
    expect(others.calls.at(-1)).toEqual({ operation: "payments.view", args: [selected.body.data.subscription.id] });
  });

  it("commission starts when the terms are accepted, and the owner is told", async () => {
    const { agent, account } = owner();
    const { id } = (await agent.post("/owner/subscription/select").send({ model: "commission" })).body.data.subscription;
    expect((await agent.post("/owner/subscription/commission/accept").send({ subscriptionId: id, accept: false })).status).toBe(400);
    const accepted = await agent.post("/owner/subscription/commission/accept").send({ subscriptionId: id, accept: true });
    expect(accepted.body.data.subscription).toMatchObject({ status: "active", pricing: { commissionPercent: 10 } });
    expect((await agent.get("/owner/subscription/current")).body.data.access.showOnMap).toBe(true);
    expect(await NotificationOutbox.countDocuments({ userId: account.id })).toBe(1);
  });

  it("is refused to an owner who is not approved", async () => {
    const { agent } = signedIn({ role: "owner", ownerStatus: "pending" });
    expect((await agent.post("/owner/subscription/select").send({ model: "fixed" })).status).toBe(403);
    expect(await OwnerSubscription.countDocuments()).toBe(0);
  });

  it("at a price that has changed since is dropped, and what was open on it given up", async () => {
    const { agent } = owner();
    const { id } = (await agent.post("/owner/subscription/select").send({ model: "commission" })).body.data.subscription;
    await SubscriptionPlan.updateOne({ planType: "commission" }, { $set: { commissionPercent: 12 }, $inc: { version: 1 } });
    const res = await agent.post("/owner/subscription/commission/accept").send({ subscriptionId: id, accept: true });
    expect([res.status, res.body.code]).toEqual([409, "PRICE_CHANGED"]);
    expect((await OwnerSubscription.findById(id))!.status).toBe("ended");
    expect(others.calls.filter((c) => c.operation === "payments.abandon").map((c) => c.args[0])).toEqual([id]);
  });

  it("another choice replaces the pending one", async () => {
    const { agent, account } = owner();
    const first = (await agent.post("/owner/subscription/select").send({ model: "fixed" })).body.data.subscription.id;
    await agent.post("/owner/subscription/select").send({ model: "commission" }).expect(201);
    expect((await OwnerSubscription.findById(first))!.status).toBe("ended");
    expect(await OwnerSubscription.countDocuments({ ownerId: account.id, status: "pending" })).toBe(1);
    expect(others.calls.filter((c) => c.operation === "payments.abandon").map((c) => c.args[0])).toEqual([first]);
  });

  it("a fixed month that is running cannot be swapped for commission", async () => {
    const { agent, account } = owner();
    await activeFixed(account.id, 20);
    const res = await agent.post("/owner/subscription/select").send({ model: "commission" });
    expect([res.status, res.body.code]).toEqual([409, "SWITCH_BLOCKED"]);
  });
});

describe("cancelling", () => {
  it("ends the active plan at once, and says so", async () => {
    const { agent, account } = owner();
    await activeFixed(account.id, 20);
    const res = await agent.post("/owner/subscription/cancel");
    expect(res.body.data).toMatchObject({ active: null, access: { receiveBookings: false } });
    expect(await NotificationOutbox.countDocuments({ userId: account.id })).toBe(1);
    expect((await agent.post("/owner/subscription/cancel")).status).toBe(409);
  });
});

describe("without the payment service", () => {
  it("an owner still sees and cancels their plan; what needs the money says it cannot", async () => {
    const { agent } = owner();
    const { id } = (await agent.post("/owner/subscription/select").send({ model: "fixed" })).body.data.subscription;
    others.paymentsDown = true;
    const current = await agent.get("/owner/subscription/current");
    expect(current.status).toBe(200);
    expect(current.body.data).toMatchObject({ pending: { id }, openPayment: null, testPaymentsEnabled: false, paymentsConfigured: false });
    const history = await agent.get("/owner/subscription/history");
    expect([history.status, history.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    expect((await admin().get("/admin/subscriptions/summary")).status).toBe(503);
    expect((await agent.post("/owner/subscription/cancel")).status).toBe(200);
    expect((await OwnerSubscription.findById(id))!.status).toBe("ended");
  });
});

describe("what was, and the admin's views", () => {
  it("history holds the subscriptions and the payment service's payments", async () => {
    const { agent, account } = owner();
    await activeFixed(account.id, 20);
    others.history = [{ id: "p1" }];
    const { data } = (await agent.get("/owner/subscription/history")).body;
    expect(data.subscriptions).toHaveLength(1);
    expect(data.payments).toEqual([{ id: "p1" }]);
  });

  it("an expired month is marked so when anything reads it", async () => {
    const { agent, account } = owner();
    const sub = await activeFixed(account.id, -1);
    expect((await agent.get("/owner/subscription/current")).body.data.active).toBeNull();
    expect((await OwnerSubscription.findById(sub._id))!.status).toBe("expired");
  });

  it("the summary counts plans here and takes money from the payment service", async () => {
    await activeFixed(objectId(), 20);
    others.totals.revenue.live = { totalPaise: 50_000, count: 1 };
    others.totals.commission.live = { grossPaise: 1_000, commissionPaise: 100, count: 1 };
    const { data } = (await admin().get("/admin/subscriptions/summary")).body;
    expect(data).toMatchObject({ counts: { active: 1 }, byModel: { fixed: 1, commission: 0 }, fixedRevenuePaise: 50_000, commissionEarnedPaise: 100 });
  });

  it("lists every owner with their plan, and one owner's standing", async () => {
    const newer = owner();
    await activeFixed(newer.account.id, 20);
    const agent = admin();
    const active = (await agent.get("/admin/subscriptions/owners?status=active")).body.data.owners as { ownerId: string }[];
    expect(active.map((o) => o.ownerId)).toEqual([newer.account.id]);
    const { standing } = (await agent.get(`/admin/owners/${newer.account.id}/subscription`)).body.data;
    expect(standing).toMatchObject({ ownerStatus: "approved", blocked: false, subscription: { status: "active" }, access: { showOnMap: true } });
    expect((await agent.get(`/admin/owners/${objectId()}/subscription`)).status).toBe(404);
  });
});
