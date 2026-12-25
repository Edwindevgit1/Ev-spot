/* What the payment service, the booking service and the server may ask: above all, that one month is given once. */
import { ObjectId } from "bson";
import { beforeEach, describe, expect, it } from "vitest";
import { addMonth } from "../src/subscriptions/domain/add-month";
import { SubscriptionRepository } from "../src/subscriptions/infrastructure/persistence/subscription.repository";
import { DAY, setupIntegration, objectId } from "./utils/integration";

const { nest, internal, createAccount } = await setupIntegration("evspot_subscription_internal_test");
const { OwnerSubscription, SubscriptionPlan } = await import("./utils/subscription-models");

const oid = () => new ObjectId();
const ask = async (operation: string, ...args: unknown[]) => (await internal(operation, args)).answer!;
const plan = (ownerId: ObjectId, extra: { status: "active" | "pending"; expiryDate?: Date; startDate?: Date; paymentStatus?: "paid" }) =>
  OwnerSubscription.create({ ownerId, planType: "fixed" as const, pricing: { planVersion: 1, monthlyAmountPaise: 50_000 }, paymentStatus: "unpaid" as const, ...extra });
const commission = (ownerId: ObjectId) =>
  OwnerSubscription.create({ ownerId, planType: "commission" as const, status: "active" as const, pricing: { planVersion: 1, commissionPercent: 10 }, paymentStatus: "not_required" as const });
const paying = (sub: { _id: ObjectId; ownerId: ObjectId }, extra: Record<string, unknown> = {}) => ({
  paymentId: oid(),
  ownerId: sub.ownerId,
  subscriptionId: sub._id,
  kind: "initial",
  createdAt: new Date(),
  period: "initial",
  ...extra,
});
const read = async (id: ObjectId) => (await OwnerSubscription.findById(id))!;

beforeEach(async () => {
  await OwnerSubscription.deleteMany({});
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: 50_000, version: 1 } }, { upsert: true });
});

describe("who may call", () => {
  it("needs the service key, and answers only its own list", async () => {
    expect((await internal("subscriptions.liveOwners", [], "wrong")).status).toBe(401);
    expect((await internal("commission.split")).status).toBe(404);
    expect((await internal("constructor")).status).toBe(404);
  });
});

describe("who is live, and on what terms", () => {
  it("says who has a live plan, and until when", async () => {
    const [fixed, free, lapsed] = [oid(), oid(), oid()];
    await plan(fixed, { status: "active", expiryDate: new Date(Date.now() + DAY) });
    await plan(lapsed, { status: "active", expiryDate: new Date(Date.now() - 1000) });
    await commission(free);
    const live = (await ask("subscriptions.liveOwners")).result as { ownerId: ObjectId; expiresAt: Date | null }[];
    expect(live.map((l) => String(l.ownerId)).sort()).toEqual([String(fixed), String(free)].sort());
    expect(live.find((l) => String(l.ownerId) === String(fixed))!.expiresAt).toBeInstanceOf(Date);
    for (const [id, is] of [
      [fixed, true],
      [free, true],
      [lapsed, false],
      [oid(), false],
    ] as const)
      expect((await ask("subscriptions.ownerHasLiveSubscription", id)).result).toBe(is);
  });

  it("names a percentage only for an owner on the commission plan", async () => {
    const [fixed, free] = [oid(), oid()];
    await plan(fixed, { status: "active", expiryDate: new Date(Date.now() + DAY) });
    const sub = await commission(free);
    const { result } = await ask("subscriptions.commissionTerms", free);
    expect(result).toMatchObject({ percent: 10 });
    expect(String(result.subscriptionId)).toBe(String(sub._id));
    expect((await ask("subscriptions.commissionTerms", fixed)).result).toBeNull();
  });
});

describe("before money is taken", () => {
  it("only an approved owner may pay, and only for a pending choice at today's price", async () => {
    const approved = createAccount({ role: "owner" });
    const pending = createAccount({ role: "owner", ownerStatus: "pending" });
    expect((await ask("subscriptions.prepareToPay", approved.id)).ok).toBe(true);
    expect((await ask("subscriptions.prepareToPay", pending.id)).error).toMatchObject({ status: 403 });

    const sub = await plan(new ObjectId(approved.id), { status: "pending" });
    expect((await ask("subscriptions.pendingForPayment", approved.id, sub.id)).result).toMatchObject({ planType: "fixed", pricing: { monthlyAmountPaise: 50_000 } });
    expect((await ask("subscriptions.pendingForPayment", objectId(), sub.id)).error).toMatchObject({ status: 404 });
    await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { version: 2 } });
    expect((await ask("subscriptions.pendingForPayment", approved.id, sub.id)).error).toMatchObject({ code: "PRICE_CHANGED" });
    expect((await read(sub._id)).status).toBe("ended");
  });

  it("renews only in the last week of a running month", async () => {
    const ownerId = oid();
    expect((await ask("subscriptions.renewable", ownerId)).error).toMatchObject({ status: 409 });
    const sub = await plan(ownerId, { status: "active", expiryDate: new Date(Date.now() + 8 * DAY) });
    expect((await ask("subscriptions.renewable", ownerId)).error).toMatchObject({ status: 409 });
    await OwnerSubscription.updateOne({ _id: sub._id }, { expiryDate: new Date(Date.now() + 6 * DAY) });
    expect(String((await ask("subscriptions.renewable", ownerId)).result._id)).toBe(sub.id);
  });
});

describe("giving a month for a payment", () => {
  it("activates once, however often it is asked, and refuses a second payment for it for good", async () => {
    const sub = await plan(oid(), { status: "pending" });
    const ref = paying(sub);
    expect((await ask("subscriptions.stillDue", ref)).result).toBe(true);
    const first = (await ask("subscriptions.applyPayment", ref)).result;
    expect(first.periodEnd).toEqual(addMonth(first.periodStart));
    expect((await ask("subscriptions.applyPayment", ref)).result).toEqual(first);
    expect(await read(sub._id)).toMatchObject({ status: "active", paymentStatus: "paid" });

    const second = paying(sub);
    expect((await ask("subscriptions.stillDue", second)).result).toBe(false);
    expect((await ask("subscriptions.applyPayment", second)).result).toBeNull();
    const after = await read(sub._id);
    expect([after.appliedPayments!.length, after.refusedPayments!.map(String)]).toEqual([1, [String(second.paymentId)]]);
  });

  it("two payments at once buy one month between them", async () => {
    const sub = await plan(oid(), { status: "pending" });
    const results = await Promise.all([ask("subscriptions.applyPayment", paying(sub)), ask("subscriptions.applyPayment", paying(sub))]);
    expect(results.filter((r) => r.result !== null)).toHaveLength(1);
    expect((await read(sub._id)).appliedPayments).toHaveLength(1);
  });

  it("is refused to a payment that names another owner", async () => {
    const sub = await plan(oid(), { status: "pending" });
    expect((await ask("subscriptions.applyPayment", paying(sub, { ownerId: oid() }))).result).toBeNull();
    expect((await read(sub._id)).status).toBe("pending");
  });

  it("adds a renewal to the running month, and refuses one for a month already bought", async () => {
    const expiry = new Date(Date.now() + 3 * DAY);
    const sub = await plan(oid(), { status: "active", paymentStatus: "paid", startDate: new Date(), expiryDate: expiry });
    const renewal = () => paying(sub, { kind: "renewal", period: `renew-${expiry.getTime()}` });
    expect((await ask("subscriptions.applyPayment", renewal())).result.periodStart).toEqual(expiry);
    expect((await read(sub._id)).expiryDate).toEqual(addMonth(expiry));
    expect((await ask("subscriptions.applyPayment", renewal())).result).toBeNull();
  });

  it("ends the plan it replaces, and brings that back if the new one then refuses the payment", async () => {
    const ownerId = oid();
    const old = await commission(ownerId);
    const next = await plan(ownerId, { status: "pending" });
    const ref = paying(next);
    // A worker that stopped after ending the old plan, before the new one was active.
    await OwnerSubscription.updateOne({ _id: old._id }, { $set: { status: "ended", endedAt: new Date(), endedForPayment: ref.paymentId } });
    await OwnerSubscription.updateOne({ _id: next._id }, { $set: { status: "ended", endedAt: new Date() } });
    expect((await ask("subscriptions.applyPayment", ref)).result).toBeNull();
    expect((await read(old._id)).status).toBe("active");
  });

  it("puts a plan back that was ended for one that could not be saved", async () => {
    const old = await commission(oid());
    await OwnerSubscription.updateOne({ _id: old._id }, { $set: { status: "ended", endedAt: new Date(), endedReason: "Switched to the fixed plan" } });
    await nest.get(SubscriptionRepository).restoreActive(old._id);
    const back = await read(old._id);
    expect([back.status, back.endedAt, back.endedReason]).toEqual(["active", undefined, undefined]);
  });

  it("describes a plan, and what it took", async () => {
    const sub = await plan(oid(), { status: "pending" });
    const ref = paying(sub);
    await ask("subscriptions.applyPayment", ref);
    expect((await ask("subscriptions.describe", sub.id)).result).toMatchObject({ id: sub.id, status: "active" });
    const records = (await ask("subscriptions.records", sub.id)).result;
    expect(records.appliedPayments.map((a: { paymentId: unknown }) => String(a.paymentId))).toEqual([String(ref.paymentId)]);
    expect((await ask("subscriptions.describe", objectId())).result).toBeNull();
    expect((await ask("subscriptions.records", "nonsense")).result).toBeNull();
  });
});

describe("what the reconciliation report reads", () => {
  it("hands over subscriptions in id order, a page at a time, with only the fields it compares", async () => {
    for (const ownerId of [oid(), oid(), oid()]) await commission(ownerId);
    const all = await OwnerSubscription.find().sort({ _id: 1 });
    expect(all.length).toBeGreaterThan(1);
    const first = (await ask("records.subscriptions", null, 1)).result as Record<string, unknown>[];
    const rest = (await ask("records.subscriptions", first[0]!._id, 2000)).result as Record<string, unknown>[];
    expect([...first, ...rest].map((r) => String(r._id))).toEqual(all.map((r) => String(r._id)));
    expect(first[0]).toHaveProperty("ownerId");
    expect(first[0]).not.toHaveProperty("paymentStatus");
    expect((await ask("records.count")).result).toBe(all.length);
  });
});
