/* Revenue recovery: a line only for a paid payment the plan's records show it took, once, however often it is run. */
import mongoose from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { setupIntegration, planData } from "./utils/integration";
import { SubscriptionClient } from "../src/clients/subscription/subscription.client";
import * as recovery from "../src/payments/recover-revenue";
import { RevenueEntry, SubscriptionPayment } from "./utils/payment-models";

const { nest } = await setupIntegration("evspot_revenue_recovery_test");
const { OwnerSubscription } = planData();
/** As the script runs it: the plans are asked of the subscription service. */
const recoverRevenue = (options: { apply: boolean }) => recovery.recoverRevenue({ ...options, plans: nest.get(SubscriptionClient), payments: SubscriptionPayment, revenue: RevenueEntry });

const PRICE = 40_000;
const at = (iso: string) => new Date(`${iso}T06:00:00.123Z`);
const JAN = at("2026-01-10");
const FEB = at("2026-02-10");
const MAR = at("2026-03-10");
const oid = () => new mongoose.Types.ObjectId();

async function plan(fields: Record<string, unknown> = {}) {
  return await OwnerSubscription.create({
    ownerId: oid(),
    planType: "fixed",
    status: "expired",
    pricing: { planVersion: 1, monthlyAmountPaise: PRICE },
    paymentStatus: "paid",
    renewalStatus: "not_applicable",
    ...fields,
  });
}
async function paid(sub: Awaited<ReturnType<typeof plan>>, fields: Record<string, unknown> = {}) {
  return await SubscriptionPayment.create({
    ownerId: sub.ownerId,
    subscriptionId: sub._id,
    kind: "initial",
    amountPaise: PRICE,
    status: "paid",
    provider: "wallet",
    providerOrderId: `wallet_${oid().toString()}`,
    paidAt: JAN,
    periodStart: JAN,
    periodEnd: FEB,
    ...fields,
  });
}
const lines = async () => (await RevenueEntry.find().sort({ paymentId: 1 })).map((l) => [l.paymentId.toString(), l.amountPaise]);
const proven = async () => Object.fromEntries((await recoverRevenue({ apply: false })).proven.map((l) => [l.paymentId, l.evidence]));
const id = (p: { _id: unknown }) => String(p._id);

beforeEach(async () => {
  await Promise.all([SubscriptionPayment.deleteMany({}), OwnerSubscription.deleteMany({}), RevenueEntry.deleteMany({})]);
});

describe("which paid payments are shown to have activated a plan", () => {
  it("the plan remembers it, or its dates are exactly the payment's", async () => {
    const remembered = await plan();
    const a = await paid(remembered);
    await OwnerSubscription.updateOne({ _id: remembered._id }, { $set: { appliedPayments: [{ paymentId: a._id, periodStart: JAN, periodEnd: FEB, at: JAN }] } });
    const b = await paid(await plan({ startDate: JAN, expiryDate: FEB }));
    const renewed = await plan({ startDate: JAN, expiryDate: MAR });
    const first = await paid(renewed);
    const second = await paid(renewed, { kind: "renewal", periodStart: FEB, periodEnd: MAR, paidAt: FEB });
    // The first month: the plan no longer starts on it here, but the renewal began exactly where it ended.
    await OwnerSubscription.updateOne({ _id: renewed._id }, { $set: { startDate: at("2025-12-01") } });
    expect(await proven()).toEqual({ [id(a)]: "applied", [id(b)]: "start_date", [id(first)]: "next_renewal", [id(second)]: "expiry_date" });
  });

  it.each([
    ["the plan was never activated", {}, {}],
    ["the plan starts a millisecond apart", { startDate: new Date(JAN.getTime() + 1), expiryDate: FEB }, {}],
    ["the renewal did not extend the plan", { startDate: JAN, expiryDate: FEB }, { kind: "renewal", periodStart: FEB, periodEnd: MAR }],
    ["the plan is a commission plan", { planType: "commission", startDate: JAN, expiryDate: FEB }, {}],
    ["the payment does not say which month", { startDate: JAN, expiryDate: FEB }, { periodStart: undefined, periodEnd: undefined }],
  ])("no line when %s", async (_name, subFields, payFields) => {
    await paid(await plan(subFields), payFields);
    const result = await recoverRevenue({ apply: true });
    expect([result.proven.length, result.unproven.length, result.added]).toEqual([0, 1, 0]);
    expect(await lines()).toEqual([]);
  });

  it("no line for either of two payments recorded for one month, or for one the plan turned away", async () => {
    const twice = await plan({ startDate: JAN, expiryDate: MAR });
    await paid(twice, { kind: "renewal", periodStart: FEB, periodEnd: MAR });
    await paid(twice, { kind: "renewal", periodStart: FEB, periodEnd: MAR });
    const refusing = await plan({ startDate: JAN, expiryDate: FEB });
    const refused = await paid(refusing);
    await OwnerSubscription.updateOne({ _id: refusing._id }, { $set: { refusedPayments: [refused._id] } });
    const result = await recoverRevenue({ apply: true });
    expect([result.proven.length, result.unproven.length]).toEqual([0, 3]);
    expect(await lines()).toEqual([]);
  });

  it("payments that are not paid are not looked at, however the plan looks", async () => {
    const sub = await plan({ startDate: JAN, expiryDate: FEB });
    await paid(sub, { status: "failed" });
    await paid(sub, { status: "created" });
    expect(await recoverRevenue({ apply: true })).toEqual({ proven: [], unproven: [], added: 0 });
  });
});

describe("adding the lines", () => {
  it("writes nothing without apply", async () => {
    await paid(await plan({ startDate: JAN, expiryDate: FEB }));
    expect((await recoverRevenue({ apply: false })).proven).toHaveLength(1);
    expect(await lines()).toEqual([]);
  });

  it("adds each line once, however many runs there are at once and after", async () => {
    const subs = await Promise.all(Array.from({ length: 4 }, () => plan({ startDate: JAN, expiryDate: FEB })));
    const payments = await Promise.all(subs.map((s) => paid(s)));
    const runs = await Promise.all(Array.from({ length: 5 }, () => recoverRevenue({ apply: true })));
    expect(runs.reduce((n, r) => n + r.added, 0)).toBe(4);
    expect(await recoverRevenue({ apply: true })).toEqual({ proven: [], unproven: [], added: 0 });
    expect(await lines()).toEqual(payments.map((p) => [id(p), PRICE]).sort());
  });

  it("dates the line when the money was paid and keeps the payment's mode, never calling an unmarked one real", async () => {
    const marked = await paid(await plan({ startDate: JAN, expiryDate: FEB }), { mode: "simulated" });
    const unmarked = await paid(await plan({ startDate: JAN, expiryDate: FEB }));
    await recoverRevenue({ apply: true });
    const line = async (p: { _id: mongoose.Types.ObjectId }) => (await RevenueEntry.findOne({ paymentId: p._id }).lean())!;
    expect([(await line(marked)).mode, (await line(unmarked)).mode]).toEqual(["simulated", undefined]);
    expect([(await line(unmarked)).createdAt, (await line(unmarked)).kind, (await line(unmarked)).planType]).toEqual([JAN, "initial", "fixed"]);
    expect((await line(unmarked)).recoveredAt).toBeInstanceOf(Date);
  });

  it("refuses to write without the unique index that keeps it to one line", async () => {
    await paid(await plan({ startDate: JAN, expiryDate: FEB }));
    await RevenueEntry.collection.dropIndex("paymentId_1");
    await expect(recoverRevenue({ apply: true })).rejects.toThrow(/unique index/);
    expect(await lines()).toEqual([]);
    await RevenueEntry.createIndexes();
  });
});
