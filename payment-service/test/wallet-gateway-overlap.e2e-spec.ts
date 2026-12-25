/*
 * One plan month, paid from the wallet and through the gateway's routes (API only; the app's screens use the wallet), in any
 * order, at once, repeated and late. Exactly one payment buys the month; any other money comes back once and stays on record.
 */
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration, planData } from "./utils/integration";
import type { WalletLine } from "./utils/wallet-service";
import { UserClient } from "../src/clients/user/user.client";
import { SubscriptionClient } from "../src/clients/subscription/subscription.client";
import { WalletClient } from "../src/clients/wallet/wallet.client";
import { SignedPaymentGateway } from "../src/payments/gateway/signed-payment.gateway";
import { PlanPaymentsService } from "../src/payments/plan-payments.service";
import { WalletPlanPaymentsService } from "../src/payments/wallet-plan-payments.service";
import { PaymentDocumentRepository } from "../src/payments/infrastructure/persistence/document/repositories/payment.repository";
import { GatewayCaptureReview, paymentRepository, RevenueEntry, SubscriptionPayment } from "./utils/payment-models";
import { paymentsConfig, SteppedPlanPayments } from "./utils/plan-payments";

const { app, nest, payments, signedIn, wallet, subscriptions } = await setupIntegration("evspot_wallet_gateway_test", { wallet: true });
const { SubscriptionPlan, OwnerSubscription } = planData();
const { Wallet, WalletTransaction } = wallet;
/** The subscription service, as this one calls it. */
const plans = () => nest.get(SubscriptionClient);
const walletService = nest.get(WalletClient);
const walletPlanPayments = nest.get(WalletPlanPaymentsService);
const reconcile = await (await import("./utils/report")).reportOver(wallet, subscriptions);

const PRICE = 50_000;
const START = 200_000;
const DAY = 24 * 60 * 60 * 1000;

async function owner() {
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: PRICE, version: 1 } }, { upsert: true });
  const o = await signedIn({ role: "owner", subscribed: false });
  await o.agent
    .post("/owner/wallet/topup")
    .send({ amountRupees: START / 100 })
    .expect(200);
  const res = await o.agent.post("/owner/subscription/select").send({ model: "fixed" }).expect(201);
  return { ...o, id: o.account.id, subscriptionId: res.body.data.subscription.id as string };
}
type Owner = Awaited<ReturnType<typeof owner>>;
const sub = async (o: Owner) => (await OwnerSubscription.findById(o.subscriptionId))!;
const walletPay = (o: Owner) => o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: o.subscriptionId });
const walletRenew = (o: Owner) => o.agent.post("/owner/subscription/fixed/renew/wallet").send({});
const open = async (o: Owner, path: string, body: object) => (await o.agent.post(path).send(body).expect(201)).body.data.payment.id as string;
const gatewayOpen = (o: Owner) => open(o, "/owner/subscription/fixed/pay", { subscriptionId: o.subscriptionId });
const gatewayRenewal = (o: Owner) => open(o, "/owner/subscription/fixed/renew", {});
const gatewayComplete = (o: Owner, id: string) => o.agent.post(`/owner/subscription/payments/${id}/test`).send({ outcome: "success" });
async function dueForRenewal() {
  const o = await owner();
  await walletPay(o).expect(201);
  const expiry = new Date(Date.now() + 2 * DAY);
  // The paid month moves with the plan, so that the two agree.
  await SubscriptionPayment.updateOne({ ownerId: o.id }, { periodStart: new Date(expiry.getTime() - 30 * DAY), periodEnd: expiry });
  await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: expiry });
  return { ...o, expiry };
}
async function result(o: Owner) {
  const lines: WalletLine[] = await WalletTransaction.find({ userId: o.id });
  return {
    spent: START - (await Wallet.findOne({ userId: o.id }))!.balancePaise,
    refunds: lines.filter((l) => l.type === "refund").length,
    paid: (await SubscriptionPayment.find({ ownerId: o.id, status: "paid" }).sort({ paidAt: 1 })).map((p) => p.provider),
    revenue: await RevenueEntry.countDocuments({ ownerId: o.id }),
  };
}
/** A wallet payment stopped after its debit, to be finished later. */
async function walletStoppedAfterDebit(o: Owner, kind: "initial" | "renewal") {
  const service = new SteppedPlanPayments(paymentRepository(), walletService, plans(), async (s) => {
    if (s === "debited") throw new Error("stop");
  });
  await expect(service.pay(await sub(o), kind, { mode: "simulated" })).rejects.toThrow("stop");
  return async () => await new SteppedPlanPayments(paymentRepository(), walletService, plans()).recover(new Date(Date.now() + 10 * 60_000));
}

describe("the gateway completes first: the wallet payment is returned", () => {
  it("for a new plan", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    const finish = await walletStoppedAfterDebit(o, "initial");
    await gatewayComplete(o, id).expect(200);
    await finish();
    expect(await result(o)).toEqual({ spent: 0, refunds: 1, paid: ["evspot-signed"], revenue: 1 });
  });

  it("for a renewal: the wallet does not buy the month after the one it was asked for", async () => {
    const o = await dueForRenewal();
    const id = await gatewayRenewal(o);
    const finish = await walletStoppedAfterDebit(o, "renewal");
    await gatewayComplete(o, id).expect(200);
    const expiry = (await sub(o)).expiryDate;
    await finish();
    expect((await sub(o)).expiryDate).toEqual(expiry);
    // The first month, and the gateway's renewal. The wallet's renewal came back.
    expect(await result(o)).toEqual({ spent: PRICE, refunds: 1, paid: ["wallet", "evspot-signed"], revenue: 2 });
  });

  it("a wallet renewal that had not taken money yet takes none", async () => {
    const o = await dueForRenewal();
    const id = await gatewayRenewal(o);
    const service = new SteppedPlanPayments(paymentRepository(), walletService, plans());
    const stale = await sub(o);
    await gatewayComplete(o, id).expect(200);
    await expect(service.pay(stale, "renewal", { mode: "simulated" })).rejects.toMatchObject({ code: "SUBSCRIPTION_CONFLICT" });
    expect(await result(o)).toEqual({ spent: PRICE, refunds: 0, paid: ["wallet", "evspot-signed"], revenue: 2 });
  });

  it("asked from the wallet afterwards, the month is not due again", async () => {
    const o = await dueForRenewal();
    await gatewayComplete(o, await gatewayRenewal(o)).expect(200);
    await walletRenew(o).expect(409);
    expect((await result(o)).spent).toBe(PRICE);
  });
});

/** A record, as the gateway's server-to-server call reports on it. */
const orderOf = async (id: string) => (await SubscriptionPayment.findById(id))!;
/** A signed report, exactly as given. */
async function post(event: object) {
  const body = JSON.stringify(event);
  const signature = createHmac("sha256", payments.gatewaySecret!).update(body).digest("hex");
  return await request(app).post("/webhooks/payments").set("content-type", "application/json").set("x-signature", signature).send(body);
}
async function webhook(id: string, providerPaymentId = `pay_${id}`, event = "payment.captured") {
  const orderId = (await orderOf(id)).providerOrderId;
  return await post(event === "payment.captured" ? { event, orderId, paymentId: providerPaymentId, amount: PRICE, currency: "INR" } : { event, orderId });
}
const later = () => new Date(Date.now() + 10 * 60_000);
const about = async (o: Owner) => (await reconcile(new Date(), 0)).findings.filter((f) => f.refs.userId === o.id).map((f) => f.code);
/** Money, months and records that add up to one month bought by one payment. */
async function oneMonth(o: Owner, by: "wallet" | "gateway", extra = 0) {
  const r = await result(o);
  expect(r.spent, "wallet money kept").toBe(by === "wallet" ? PRICE : extra ? -extra : 0);
  expect(r.paid).toHaveLength(1);
  expect(r.paid[0]).toBe(by === "wallet" ? "wallet" : "evspot-signed");
  expect(r.revenue).toBe(1);
  expect((await sub(o)).appliedPayments).toHaveLength(1);
}

describe("the wallet completes first: a gateway capture for that month is returned", () => {
  it.each(["webhook", "checkout"] as const)("for a new plan, by %s", async (route) => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await walletPay(o).expect(201);
    const expiry = (await sub(o)).expiryDate;
    if (route === "webhook") expect((await webhook(id)).status).toBe(200);
    else {
      const res = await gatewayComplete(o, id).expect(409);
      expect(res.body.code).toBe("PAYMENT_NOT_APPLIED");
      expect(res.body.message).toContain("returned to your wallet");
    }
    // The wallet month stands, and the card money is in the wallet on top of what was left.
    expect(await result(o)).toEqual({ spent: 0, refunds: 1, paid: ["wallet"], revenue: 1 });
    expect((await sub(o)).expiryDate).toEqual(expiry);
    const record = await orderOf(id);
    expect([record.status, !!record.capturedAt, !!record.returnedAt, !!record.providerPaymentId]).toEqual(["failed", true, true, true]);
    expect(await about(o)).toEqual([]);
  });

  it("for a renewal: the month after is not bought", async () => {
    const o = await dueForRenewal();
    const id = await gatewayRenewal(o);
    await walletRenew(o).expect(201);
    const expiry = (await sub(o)).expiryDate;
    expect((await webhook(id)).status).toBe(200);
    expect((await sub(o)).expiryDate).toEqual(expiry);
    expect(await result(o)).toEqual({ spent: PRICE, refunds: 1, paid: ["wallet", "wallet"], revenue: 2 });
  });

  it("a capture repeated many times, at once and later, is returned once", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await walletPay(o).expect(201);
    const answers = await Promise.all(Array.from({ length: 8 }, () => webhook(id)));
    expect(answers.map((a) => a.status)).toEqual(Array(8).fill(200));
    await webhook(id);
    await walletPlanPayments.recover(later());
    expect(await result(o)).toEqual({ spent: 0, refunds: 1, paid: ["wallet"], revenue: 1 });
  });
});

describe("both at once", () => {
  it.each(["initial", "renewal"] as const)("%s: one buys the month, the other is returned or never taken", async (kind) => {
    for (let i = 0; i < 4; i++) {
      const o = kind === "initial" ? await owner() : await dueForRenewal();
      const id = kind === "initial" ? await gatewayOpen(o) : await gatewayRenewal(o);
      const [w, g] = await Promise.all([kind === "initial" ? walletPay(o) : walletRenew(o), webhook(id), webhook(id)]);
      expect([201, 409]).toContain(w.status);
      expect(g.status).toBe(200);
      await walletPlanPayments.recover(later());
      const months = kind === "initial" ? 1 : 2;
      const r = await result(o);
      expect(r.paid).toHaveLength(months);
      expect(r.revenue).toBe(months);
      // The gateway won: only the earlier month left the wallet. The wallet won: the card money came back as well.
      expect(r.spent).toBe((await orderOf(id)).status === "paid" ? (months - 1) * PRICE : months * PRICE - PRICE);
      expect((await sub(o)).appliedPayments).toHaveLength(months);
      expect(await about(o)).toEqual([]);
    }
  });

  it("checkout and webhook for one capture together: one application", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    const [a, b] = await Promise.all([gatewayComplete(o, id), webhook(id, `pay_test_${id}`)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await oneMonth(o, "gateway");
  });

  it("two orders for one month, both captured at once: one applied, one returned", async () => {
    const o = await owner();
    const first = await gatewayOpen(o);
    const record = await orderOf(first);
    const second = new mongoose.Types.ObjectId();
    await SubscriptionPayment.collection.insertOne({ ...record.toObject(), _id: second, providerOrderId: `${record.providerOrderId}_b` });
    expect((await Promise.all([webhook(first), webhook(second.toString())])).map((a) => a.status)).toEqual([200, 200]);
    await oneMonth(o, "gateway", PRICE);
    expect((await result(o)).refunds).toBe(1);
  });

  it("a second capture, under another id, on a paid order is recorded and returned once", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    expect((await webhook(id, "pay_one")).status).toBe(200);
    expect((await Promise.all(Array.from({ length: 5 }, () => webhook(id, "pay_two")))).map((a) => a.status)).toEqual(Array(5).fill(200));
    await walletPlanPayments.recover(later());
    await oneMonth(o, "gateway", PRICE);
    const record = await orderOf(id);
    expect(record.providerPaymentId).toBe("pay_one");
    expect(record.extraCaptures!.map((e) => [e.providerPaymentId, !!e.returnedAt])).toEqual([["pay_two", true]]);
    expect(await about(o)).toEqual([]);
  });
});

describe("late and out of order", () => {
  it("a capture after the same order reported failure is not ignored", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await webhook(id, "", "payment.failed").then((r) => expect(r.status).toBe(200));
    expect((await orderOf(id)).status).toBe("failed");
    expect((await webhook(id)).status).toBe(200);
    await oneMonth(o, "gateway");
  });

  it("a failure reported after the capture changes nothing", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await webhook(id);
    await webhook(id, "", "payment.failed");
    expect((await orderOf(id)).status).toBe("paid");
  });

  it.each(["cancelled", "replaced"] as const)("a capture after the selection was %s is returned", async (how) => {
    const o = await owner();
    const id = await gatewayOpen(o);
    if (how === "cancelled") await o.agent.post("/owner/subscription/cancel").expect(200);
    else await o.agent.post("/owner/subscription/select").send({ model: "fixed" }).expect(201);
    expect((await orderOf(id)).status).toBe("failed");
    expect((await webhook(id)).status).toBe(200);
    expect(await result(o)).toEqual({ spent: -PRICE, refunds: 1, paid: [], revenue: 0 });
    expect(await about(o)).toEqual([]);
  });

  it("an order left over from last month is not reused, and if captured is returned", async () => {
    const o = await dueForRenewal();
    const old = await gatewayRenewal(o);
    await walletRenew(o).expect(201);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: new Date(Date.now() + DAY) });
    expect(await gatewayRenewal(o)).not.toBe(old);
    expect((await webhook(old)).status).toBe(200);
    expect((await orderOf(old)).returnedAt).toBeTruthy();
  });

  it("a wallet request finishes a capture that is waiting, instead of charging for the month", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await SubscriptionPayment.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { providerPaymentId: "pay_waiting", capturedAt: new Date() } });
    await walletPay(o).expect(409);
    await oneMonth(o, "gateway");
  });

  it("one capture id cannot buy for a second order, and the report of it is kept", async () => {
    const [a, b] = [await owner(), await owner()];
    await webhook(await gatewayOpen(a), "pay_shared");
    const other = await gatewayOpen(b);
    expect((await webhook(other, "pay_shared")).status).toBe(200);
    expect([(await orderOf(other)).status, (await sub(b)).status]).toEqual(["created", "pending"]);
    expect(await reviews({ providerPaymentId: "pay_shared" })).toEqual([["payment_id_used", PRICE]]);
    expect(await about(b)).toEqual(["gateway_capture_for_review"]);
  });

  it("one capture id reported for two orders at once: it buys for one, and the other keeps the report", async () => {
    const [a, b] = [await owner(), await owner()];
    const ids = [await gatewayOpen(a), await gatewayOpen(b)];
    const shared = `pay_two_orders_${ids[0]}`;
    expect((await Promise.all(ids.map((id) => webhook(id, shared)))).map((r) => r.status)).toEqual([200, 200]);
    expect(await SubscriptionPayment.countDocuments({ _id: { $in: ids }, status: "paid" })).toBe(1);
    expect(await reviews({ providerPaymentId: shared })).toEqual([["payment_id_used", PRICE]]);
  });

  it("a second capture id that another order already has is not returned a second time", async () => {
    const [a, b] = [await owner(), await owner()];
    const [first, second] = [await gatewayOpen(a), await gatewayOpen(b)];
    await webhook(first, `pay_a_${first}`);
    await webhook(second, `pay_b_${second}`);
    expect((await webhook(second, `pay_a_${first}`)).status).toBe(200);
    expect((await result(b)).refunds).toBe(0);
    expect((await orderOf(second)).extraCaptures).toBeUndefined();
  });
});

describe("orders opened before they named their month", () => {
  const forgetMonth = (id: string) => SubscriptionPayment.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { period: 1 } });

  it("applies when nothing else was bought on the plan since", async () => {
    const o = await dueForRenewal();
    const id = await gatewayRenewal(o);
    await forgetMonth(id);
    expect((await webhook(id)).status).toBe(200);
    expect((await orderOf(id)).status).toBe("paid");
  });

  it.each(["wallet", "gateway, by older code"] as const)("is returned when the plan was paid since by the %s", async (by) => {
    const o = await dueForRenewal();
    const id = await gatewayRenewal(o);
    await forgetMonth(id);
    if (by === "wallet") await walletRenew(o).expect(201);
    else
      await SubscriptionPayment.create({
        ownerId: o.id,
        subscriptionId: o.subscriptionId,
        kind: "renewal",
        amountPaise: PRICE,
        status: "paid",
        provider: "evspot-signed",
        providerOrderId: `order_old_${id}`,
        paidAt: new Date(),
      });
    const expiry = (await sub(o)).expiryDate;
    expect((await webhook(id)).status).toBe(200);
    expect([(await orderOf(id)).returnedAt !== undefined, (await sub(o)).expiryDate]).toEqual([true, expiry]);
  });

  it("is not handed out again", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await forgetMonth(id);
    expect(await gatewayOpen(o)).not.toBe(id);
  });
});

describe("money that is not marked simulated", () => {
  it("is never moved: the capture is kept as owed and the report names it", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await walletPay(o).expect(201);
    await SubscriptionPayment.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { mode: 1 } });
    const outcome = (await walletPlanPayments.capture(await orderOf(id), "pay_live"))!;
    expect([outcome.applied, outcome.payment.status, outcome.payment.returnedAt]).toEqual([false, "failed", undefined]);
    await walletPlanPayments.capture(await orderOf(id), "pay_live_again");
    await walletPlanPayments.recover(later());
    expect(await result(o)).toEqual({ spent: PRICE, refunds: 0, paid: ["wallet"], revenue: 1 });
    expect(await about(o)).toEqual(["gateway_capture_unresolved", "gateway_extra_capture_unreturned"]);
  });
});

describe("a worker that wakes up late on the gateway side", () => {
  /** Held just before one of its writes. */
  function heldBefore(method: "applyPayment" | "creditRevenue" | "settlePayment") {
    let reached!: () => void;
    let release!: () => void;
    const atWrite = new Promise<void>((r) => (reached = r));
    const gate = new Promise<void>((r) => (release = r));
    const held = async () => {
      reached();
      await gate;
    };
    const repo = paymentRepository();
    const client = Object.create(plans()) as ReturnType<typeof plans>;
    if (method === "applyPayment") {
      // The plan's own write is made in the subscription service: held before this worker asks for it.
      client.applyPayment = async (ref) => {
        await held();
        return await plans().applyPayment(ref);
      };
    } else {
      const original = (repo[method] as (...args: unknown[]) => Promise<unknown>).bind(repo);
      (repo as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
        await held();
        return await original(...args);
      };
    }
    return { service: new SteppedPlanPayments(repo, walletService, client), atWrite, release };
  }

  it.each(["applyPayment", "creditRevenue", "settlePayment"] as const)("held before %s while another finished, it adds nothing", async (method) => {
    const o = await owner();
    const id = await gatewayOpen(o);
    const slow = heldBefore(method);
    const first = slow.service.capture(await orderOf(id), `pay_slow_${id}`);
    await slow.atWrite;
    expect((await webhook(id, `pay_slow_${id}`)).status).toBe(200);
    slow.release();
    expect((await first)!.applied).toBe(true);
    await oneMonth(o, "gateway");
  });

  it("held before closing a returned capture while another returned it, it returns nothing more", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await walletPay(o).expect(201);
    const slow = heldBefore("settlePayment");
    const first = slow.service.capture(await orderOf(id), `pay_slow_${id}`);
    await slow.atWrite;
    await webhook(id, `pay_slow_${id}`);
    slow.release();
    await first;
    expect(await result(o)).toEqual({ spent: 0, refunds: 1, paid: ["wallet"], revenue: 1 });
  });
});

const reviews = async (filter: object) => (await GatewayCaptureReview.find(filter).sort({ createdAt: 1, _id: 1 })).map((r) => [r.reason, r.amountPaise]);
const untouched = async (id: string) => {
  const p = await orderOf(id);
  return [p.status, p.capturedAt, p.providerPaymentId];
};

describe("the amount and currency must be the order's", () => {
  const wrong: [string, object, string, number | undefined][] = [
    ["less", { amount: PRICE - 1, currency: "INR" }, "amount_mismatch", PRICE - 1],
    ["more", { amount: PRICE + 1, currency: "INR" }, "amount_mismatch", PRICE + 1],
    ["another currency", { amount: PRICE, currency: "USD" }, "currency_mismatch", PRICE],
    ["no amount", { currency: "INR" }, "amount_missing", undefined],
    ["no currency", { amount: PRICE }, "amount_missing", PRICE],
    ["an amount that is not a number", { amount: String(PRICE), currency: "INR" }, "amount_missing", undefined],
  ];

  it.each(wrong)("%s: nothing is applied or moved, the report is kept once, and a correct one still works", async (_name, money, reason, amount) => {
    const o = await owner();
    const id = await gatewayOpen(o);
    const orderId = (await orderOf(id)).providerOrderId;
    const event = { event: "payment.captured", orderId, paymentId: `pay_bad_${id}`, ...money };
    expect((await Promise.all(Array.from({ length: 5 }, () => post(event)))).map((r) => r.status)).toEqual(Array(5).fill(200));
    expect(await untouched(id)).toEqual(["created", undefined, undefined]);
    expect(await result(o)).toEqual({ spent: 0, refunds: 0, paid: [], revenue: 0 });
    expect((await sub(o)).status).toBe("pending");
    expect(await reviews({ orderId })).toEqual([[reason, amount]]);
    expect(await about(o)).toEqual(["gateway_capture_for_review"]);

    expect((await webhook(id)).status).toBe(200);
    await oneMonth(o, "gateway");
  });

  it("a second capture with another amount on a paid order is not returned by itself", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await webhook(id);
    await post({ event: "payment.captured", orderId: (await orderOf(id)).providerOrderId, paymentId: `pay_odd_${id}`, amount: 1, currency: "INR" });
    await oneMonth(o, "gateway");
    expect((await orderOf(id)).extraCaptures).toBeUndefined();
    expect(await about(o)).toEqual(["gateway_capture_for_review"]);
  });
});

describe("captures that match nothing are kept", () => {
  it("for an order the database does not hold, once however often it is reported", async () => {
    const event = { event: "payment.captured", orderId: "order_nowhere", paymentId: "pay_nowhere", amount: 4200, currency: "INR" };
    expect((await Promise.all(Array.from({ length: 6 }, () => post(event)))).map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(await reviews({ orderId: "order_nowhere" })).toEqual([["unknown_order", 4200]]);
    const found = (await reconcile(new Date(), 0)).findings.filter((f) => f.code === "gateway_capture_for_review" && f.amountPaise === 4200);
    expect(found).toMatchObject([{ severity: "confirmed", refs: { captureIds: [expect.any(String)] } }]);
  });

  it("with no order or no payment named", async () => {
    expect((await post({ event: "payment.captured", paymentId: "pay_orderless", amount: 1, currency: "INR" })).status).toBe(200);
    expect((await post({ event: "payment.captured", orderId: "order_paymentless", amount: 2, currency: "INR" })).status).toBe(200);
    expect(await reviews({ $or: [{ providerPaymentId: "pay_orderless" }, { orderId: "order_paymentless" }] })).toEqual([
      ["incomplete", 1],
      ["incomplete", 2],
    ]);
  });

  it("for a wallet reference: refused as before, and kept", async () => {
    const o = await owner();
    await walletPay(o).expect(201);
    const reference = (await SubscriptionPayment.findOne({ ownerId: o.id }))!.providerOrderId;
    expect((await post({ event: "payment.captured", orderId: reference, paymentId: "pay_at_wallet", amount: PRICE, currency: "INR" })).status).toBe(400);
    expect(await reviews({ orderId: reference })).toEqual([["not_a_gateway_order", PRICE]]);
  });

  it("success is not reported when the capture could not be saved", async () => {
    const spy = vi.spyOn(PaymentDocumentRepository.prototype, "noteCapture").mockRejectedValueOnce(new Error("write failed"));
    const event = { event: "payment.captured", orderId: "order_retry", paymentId: "pay_retry", amount: 7, currency: "INR" };
    expect((await post(event)).status).toBe(500);
    spy.mockRestore();
    expect((await post(event)).status).toBe(200);
    expect(await reviews({ orderId: "order_retry" })).toEqual([["unknown_order", 7]]);
  });

  it("nothing unsigned is kept", async () => {
    await request(app)
      .post("/webhooks/payments")
      .set("content-type", "application/json")
      .set("x-signature", "0".repeat(64))
      .send(JSON.stringify({ event: "payment.captured", orderId: "order_forged", paymentId: "p" }))
      .expect(401);
    expect(await reviews({ orderId: "order_forged" })).toEqual([]);
  });
});

describe("the checkout call has no amount, so it applies nothing", () => {
  const checkout = async (o: Owner, id: string, paymentId = `pay_${id}`) => {
    const signature = createHmac("sha256", payments.gatewaySecret!)
      .update(`${(await orderOf(id)).providerOrderId}|${paymentId}`)
      .digest("hex");
    return await o.agent.post(`/owner/subscription/payments/${id}/verify`).send({ providerPaymentId: paymentId, signature });
  };

  it("waits for the gateway's report, then answers with the result", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    for (let i = 0; i < 2; i++) expect((await checkout(o, id)).status).toBe(202);
    expect((await sub(o)).status).toBe("pending");
    expect(await untouched(id)).toEqual(["created", undefined, undefined]);
    expect(await about(o)).toEqual(["gateway_capture_for_review"]);
    expect((await webhook(id)).status).toBe(200);
    expect(await about(o)).toEqual([]);
    const after = await checkout(o, id);
    expect([after.status, after.body.data.payment.status]).toEqual([200, "paid"]);
    await oneMonth(o, "gateway");
  });
});

describe("the mode is the order's, not the configuration's", () => {
  /** The same application with simulation switched off, as after a configuration change. */
  const unsimulated = () =>
    new PlanPaymentsService(
      paymentRepository(),
      new SignedPaymentGateway(payments.gatewaySecret),
      new SteppedPlanPayments(paymentRepository(), walletService, plans()),
      nest.get(UserClient),
      plans(),
      paymentsConfig(false),
    );
  const reportTo = async (service: PlanPaymentsService, id: string) => {
    const event = { event: "payment.captured", orderId: (await orderOf(id)).providerOrderId, paymentId: `pay_${id}`, amount: PRICE, currency: "INR" };
    const raw = JSON.stringify(event);
    await service.handleWebhook(raw, createHmac("sha256", payments.gatewaySecret!).update(raw).digest("hex"), event);
  };
  const forgetMode = (id: string) => SubscriptionPayment.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { mode: 1 } });

  it("is stored on the order when it is opened", async () => {
    const o = await owner();
    const record = await orderOf(await gatewayOpen(o));
    expect([record.mode, record.currency]).toEqual(["simulated", "INR"]);
  });

  it("a simulated order captured with simulation off is still simulated, in revenue and in a return", async () => {
    const [applied, returned] = [await owner(), await owner()];
    const [a, b] = [await gatewayOpen(applied), await gatewayOpen(returned)];
    await walletPay(returned).expect(201);
    await reportTo(unsimulated(), a);
    await reportTo(unsimulated(), b);
    expect((await RevenueEntry.findOne({ paymentId: a }))!.mode).toBe("simulated");
    expect((await result(returned)).refunds).toBe(1);
  });

  it("an order with no mode gets none from a capture, and its money is never moved", async () => {
    const [applied, returned] = [await owner(), await owner()];
    const [a, b] = [await gatewayOpen(applied), await gatewayOpen(returned)];
    await forgetMode(a);
    await forgetMode(b);
    await walletPay(returned).expect(201);
    await webhook(a);
    await webhook(b);
    expect([(await orderOf(a)).status, (await orderOf(a)).mode, (await RevenueEntry.findOne({ paymentId: a }))!.mode]).toEqual(["paid", undefined, undefined]);
    expect([(await orderOf(b)).status, (await result(returned)).refunds]).toEqual(["failed", 0]);
  });

  it("the test endpoint will not pretend a capture on an order that is not simulated", async () => {
    const o = await owner();
    const id = await gatewayOpen(o);
    await forgetMode(id);
    await gatewayComplete(o, id).expect(403);
    expect(await untouched(id)).toEqual(["created", undefined, undefined]);
  });
});
