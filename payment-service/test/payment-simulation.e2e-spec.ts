/*
 * With payments simulated: every payment and revenue line says so, whatever a client sends; the admin's real revenue holds
 * none of it; and a wallet payment cannot be settled through the gateway's routes.
 */
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent, planData } from "./utils/integration";
import { PaymentDocumentRepository } from "../src/payments/infrastructure/persistence/document/repositories/payment.repository";
import { RevenueEntry, SubscriptionPayment } from "./utils/payment-models";

process.env.PAYMENT_GATEWAY_SECRET = "simulation-test-secret-123456";

const { app, signedIn, createAccount, signIn } = await setupIntegration("evspot_payment_simulation_test", { wallet: true });
const { default: request } = await import("supertest");
const { SubscriptionPlan, OwnerSubscription } = planData();

const PRICE = 50_000;
const DAY = 24 * 60 * 60 * 1000;
const sign = (data: string) => createHmac("sha256", process.env.PAYMENT_GATEWAY_SECRET!).update(data).digest("hex");
const oid = (id: string) => new mongoose.Types.ObjectId(id);

let admin: Agent | null = null;
const adminGet = async (path: string) => {
  admin ??= await signIn(await createAccount({ role: "admin" }));
  return (await admin.get(path)).body.data;
};
const revenueNow = () => adminGet("/admin/subscriptions/revenue");

async function selected(rupees = 0) {
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: PRICE, version: 1 } }, { upsert: true });
  const owner = await signedIn({ role: "owner", subscribed: false });
  if (rupees) await owner.agent.post("/owner/wallet/topup").send({ amountRupees: rupees }).expect(200);
  const res = await owner.agent.post("/owner/subscription/select").send({ model: "fixed" });
  return { ...owner, subscriptionId: res.body.data.subscription.id as string };
}
type Owner = Awaited<ReturnType<typeof selected>>;

async function gatewayPayment(o: Owner) {
  const res = await o.agent.post("/owner/subscription/fixed/pay").send({ subscriptionId: o.subscriptionId });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.payment as { id: string; providerOrderId: string };
}
const webhook = async (event: object) => {
  const body = JSON.stringify(event);
  return await request(app).post("/webhooks/payments").set("content-type", "application/json").set("x-signature", sign(body)).send(body);
};
const stored = async (ownerId: string) => ({
  payments: await SubscriptionPayment.collection.find({ ownerId: oid(ownerId) }).toArray(),
  revenue: await RevenueEntry.collection.find({ ownerId: oid(ownerId) }).toArray(),
});
const modes = (rows: Record<string, unknown>[]) => rows.map((r) => r.mode);

afterEach(() => vi.restoreAllMocks());

describe("every way of paying is stored as simulated, on the payment and its revenue line", () => {
  it("wallet payment and wallet renewal", async () => {
    const o = await selected(2000);
    await o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: o.subscriptionId }).expect(201);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: new Date(Date.now() + 2 * DAY) });
    await o.agent.post("/owner/subscription/fixed/renew/wallet").send({}).expect(201);
    const { payments, revenue } = await stored(o.account.id);
    expect(modes(payments)).toEqual(["simulated", "simulated"]);
    expect(modes(revenue)).toEqual(["simulated", "simulated"]);
    // The plan still works as before.
    expect((await o.agent.get("/owner/subscription/current")).body.data.access.receiveBookings).toBe(true);
  });

  it("test payment, verified checkout and webhook, whatever the reference looks like", async () => {
    const [a, b, c] = [await selected(), await selected(), await selected()];
    const pa = await gatewayPayment(a);
    await a.agent.post(`/owner/subscription/payments/${pa.id}/test`).send({ outcome: "success" }).expect(200);
    const pb = await gatewayPayment(b);
    await b.agent
      .post(`/owner/subscription/payments/${pb.id}/verify`)
      .send({ providerPaymentId: "pay_Lk29XnotATest", signature: sign(`${pb.providerOrderId}|pay_Lk29XnotATest`) })
      .expect(202);
    expect((await webhook({ event: "payment.captured", orderId: pb.providerOrderId, paymentId: "pay_Lk29XnotATest", amount: PRICE, currency: "INR" })).status).toBe(200);
    const pc = await gatewayPayment(c);
    expect((await webhook({ event: "payment.captured", orderId: pc.providerOrderId, paymentId: "pay_hook_9", amount: PRICE, currency: "INR", mode: "live" })).status).toBe(200);
    for (const o of [a, b, c]) {
      const { payments, revenue } = await stored(o.account.id);
      expect([modes(payments), modes(revenue)]).toEqual([["simulated"], ["simulated"]]);
    }
  });

  it("a failed test payment is marked too, and earns no revenue line", async () => {
    const o = await selected();
    const p = await gatewayPayment(o);
    await o.agent.post(`/owner/subscription/payments/${p.id}/test`).send({ outcome: "failure" }).expect(200);
    const { payments, revenue } = await stored(o.account.id);
    expect(payments.map((x) => [x.status, x.mode])).toEqual([["failed", "simulated"]]);
    expect(revenue).toEqual([]);
  });
});

describe("a client cannot say what kind of money a payment is", () => {
  it("every owner payment route refuses a mode, and nothing is paid", async () => {
    const o = await selected(600);
    const p = await gatewayPayment(o);
    const mode = "live";
    const calls: [string, object][] = [
      ["/owner/subscription/select", { model: "fixed", mode }],
      ["/owner/subscription/fixed/pay", { subscriptionId: o.subscriptionId, mode }],
      ["/owner/subscription/fixed/pay/wallet", { subscriptionId: o.subscriptionId, mode }],
      [`/owner/subscription/payments/${p.id}/test`, { outcome: "success", mode }],
      [`/owner/subscription/payments/${p.id}/verify`, { providerPaymentId: "pay_z", signature: sign(`${p.providerOrderId}|pay_z`), mode }],
    ];
    for (const [path, body] of calls) expect((await o.agent.post(path).send(body)).status, path).toBe(400);
    expect((await stored(o.account.id)).payments.map((x) => [x.status, x.mode])).toEqual([["created", "simulated"]]);
  });
});

describe("a wallet payment is not the gateway's to settle", () => {
  async function walletLeftOpen() {
    const o = await selected();
    const id = new mongoose.Types.ObjectId();
    await SubscriptionPayment.create({
      _id: id,
      ownerId: o.account.id,
      subscriptionId: o.subscriptionId,
      kind: "initial",
      amountPaise: PRICE,
      status: "created",
      provider: "wallet",
      providerOrderId: `wallet_${id.toString()}`,
      mode: "simulated",
    });
    return { o, id: id.toString(), orderId: `wallet_${id.toString()}` };
  }

  it("test, verify and webhook are refused even with a valid signature, and change nothing", async () => {
    const { o, id, orderId } = await walletLeftOpen();
    for (const outcome of ["success", "failure"]) expect((await o.agent.post(`/owner/subscription/payments/${id}/test`).send({ outcome })).status).toBe(400);
    const verify = await o.agent.post(`/owner/subscription/payments/${id}/verify`).send({ providerPaymentId: "pay_x", signature: sign(`${orderId}|pay_x`) });
    expect(verify.status).toBe(400);
    expect(verify.body.message).toContain("wallet");
    expect((await webhook({ event: "payment.captured", orderId, paymentId: "pay_y" })).status).toBe(400);
    expect((await webhook({ event: "payment.failed", orderId })).status).toBe(400);
    expect((await SubscriptionPayment.findById(id))!.status).toBe("created");
    expect((await OwnerSubscription.findById(o.subscriptionId))!.status).toBe("pending");
  });

  it("and is not handed out as the open gateway payment", async () => {
    const { o, id } = await walletLeftOpen();
    expect((await gatewayPayment(o)).id).not.toBe(id);
  });
});

describe("admin revenue", () => {
  it("keeps simulated and unclassified money out of real revenue, and never rewrites old records", async () => {
    const before = await revenueNow();
    const summaryBefore = await adminGet("/admin/subscriptions/summary");
    const [ownerId, paymentId, oldPaymentId] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const line = { ownerId, subscriptionId: new mongoose.Types.ObjectId(), kind: "initial", planType: "fixed", createdAt: new Date(), updatedAt: new Date() };
    // A line from before the mode existed, with a reference that looks like a test, and one a real gateway would write.
    await RevenueEntry.collection.insertOne({ ...line, paymentId: oldPaymentId, amountPaise: 700 });
    await RevenueEntry.collection.insertOne({ ...line, paymentId, amountPaise: 900, mode: "live" });
    const old = await RevenueEntry.collection.findOne({ paymentId: oldPaymentId });

    const after = await revenueNow();
    expect([after.balancePaise - before.balancePaise, after.count - before.count]).toEqual([900, 1]);
    expect(after.unclassified.totalPaise - before.unclassified.totalPaise).toBe(700);
    expect(after.simulated).toEqual(before.simulated);
    expect(after.entries.find((e: { paymentId: string }) => e.paymentId === oldPaymentId.toString()).mode).toBeNull();
    const summary = await adminGet("/admin/subscriptions/summary");
    expect(summary.fixedRevenuePaise - summaryBefore.fixedRevenuePaise).toBe(900);
    expect(summary.unclassifiedRevenuePaise - summaryBefore.unclassifiedRevenuePaise).toBe(700);
    expect(summary.simulatedRevenuePaise).toBe(summaryBefore.simulatedRevenuePaise);
    expect(await RevenueEntry.collection.findOne({ paymentId: oldPaymentId })).toEqual(old);
  });

  it("lists paid payments with no revenue line apart, with their mode, and in no total", async () => {
    const before = await revenueNow();
    const ownerId = new mongoose.Types.ObjectId();
    const row = (amountPaise: number, extra: object) => ({
      _id: new mongoose.Types.ObjectId(),
      ownerId,
      subscriptionId: new mongoose.Types.ObjectId(),
      kind: "initial",
      amountPaise,
      status: "paid",
      provider: "evspot-signed",
      providerOrderId: `order_${new mongoose.Types.ObjectId().toString()}`,
      paidAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...extra,
    });
    const rows = [row(100, {}), row(200, { mode: "simulated" }), row(400, { mode: "live" }), row(800, { status: "failed" })];
    await SubscriptionPayment.collection.insertMany(rows);
    const after = await revenueNow();
    expect([after.missing.count - before.missing.count, after.missing.totalPaise - before.missing.totalPaise]).toEqual([3, 700]);
    const mine = after.missing.payments.filter((p: { ownerId: string }) => p.ownerId === ownerId.toString()) as { amountPaise: number; mode: string | null }[];
    expect(mine.map((p) => [p.amountPaise, p.mode]).sort()).toEqual([
      [100, null],
      [200, "simulated"],
      [400, "live"],
    ]);
    expect([after.balancePaise, after.simulated, after.unclassified]).toEqual([before.balancePaise, before.simulated, before.unclassified]);
  });
});

describe("when something fails between payment and revenue line", () => {
  const missingFor = async (ownerId: string) => ((await revenueNow()).missing.payments as { ownerId: string; mode: string | null }[]).filter((p) => p.ownerId === ownerId);

  it("a wallet revenue write that fails leaves the payment unfinished, and a retry finishes it without a second charge", async () => {
    const o = await selected(600);
    vi.spyOn(PaymentDocumentRepository.prototype, "creditRevenue").mockRejectedValueOnce(new Error("write failed"));
    const pay = () => o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: o.subscriptionId });
    expect((await pay()).status).toBe(500);
    expect((await stored(o.account.id)).payments.map((p) => p.status)).toEqual(["created"]);
    expect((await pay()).status).toBe(201);
    const { payments, revenue } = await stored(o.account.id);
    expect([payments.map((p) => p.status), revenue.length]).toEqual([["paid"], 1]);
    expect((await o.agent.get("/owner/wallet")).body.data.balancePaise).toBe(10_000);
  });

  it("a paid payment with no revenue line, as older code could leave one, is listed as missing", async () => {
    const o = await selected();
    const p = await gatewayPayment(o);
    await SubscriptionPayment.collection.updateOne({ _id: oid(p.id) }, { $set: { status: "paid", paidAt: new Date() } });
    expect((await missingFor(o.account.id)).map((x) => x.mode)).toEqual(["simulated"]);
  });

  it("a gateway payment whose activation fails is not marked paid, and the next call finishes it", async () => {
    const o = await selected();
    const p = await gatewayPayment(o);
    vi.spyOn(planData().SubscriptionRepository.prototype, "applyPayment").mockRejectedValueOnce(new Error("write failed"));
    const complete = () => o.agent.post(`/owner/subscription/payments/${p.id}/test`).send({ outcome: "success" });
    expect((await complete()).status).toBe(500);
    expect((await stored(o.account.id)).payments.map((x) => x.status)).toEqual(["created"]);
    expect((await complete()).status).toBe(200);
    const { payments, revenue } = await stored(o.account.id);
    expect([payments.map((x) => x.status), revenue.length]).toEqual([["paid"], 1]);
  });
});
