/* The app as it runs when nothing turns simulation on: no pretend money can be made, and none is ever counted as real. */
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

// Before the app's config is loaded. /dev/null keeps a developer's own server/.env out of it.
process.env.DOTENV_CONFIG_PATH = "/dev/null";
process.env.PAYMENTS_SIMULATED = "false";
delete process.env.PAYMENT_GATEWAY_SECRET;

const { app, env, signedIn, createAccount, signIn } = await setupIntegration("evspot_payments_off_test");
const { default: request } = await import("supertest");
const { SubscriptionPlan, SubscriptionPayment, RevenueEntry, OwnerSubscription } = await import("./models/subscription.model.js");
const { Wallet } = await import("../wallet/models/wallet.model.js");

const PRICE = 50_000;
const devSign = (data: string) => createHmac("sha256", "evspot-development-payment-secret").update(data).digest("hex");

async function selected() {
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: PRICE, version: 1 } }, { upsert: true });
  const owner = await signedIn({ role: "owner", subscribed: false });
  const res = await owner.agent.post("/owner/subscription/select").send({ model: "fixed" });
  return { ...owner, subscriptionId: res.body.data.subscription.id as string };
}
/** An open gateway payment, saved directly: with no secret the app will not make one. */
const openPayment = async (ownerId: string, subscriptionId: string) =>
  await SubscriptionPayment.create({
    ownerId,
    subscriptionId,
    kind: "initial",
    amountPaise: PRICE,
    status: "created",
    provider: "evspot-signed",
    providerOrderId: `order_${new mongoose.Types.ObjectId().toString()}`,
  });

describe("payments with simulation off", () => {
  it("has no simulation and no signing secret", () => {
    expect(env.paymentsSimulated).toBe(false);
    expect(env.paymentSecret).toBeUndefined();
  });

  it("refuses test top-ups for drivers and owners, and moves no money", async () => {
    const driver = await signedIn({ role: "user" });
    const owner = await signedIn({ role: "owner" });
    expect((await driver.agent.post("/wallet/topup").send({ amountRupees: 500 })).status).toBe(503);
    expect((await owner.agent.post("/owner/wallet/topup").send({ amountRupees: 500 })).status).toBe(503);
    expect((await driver.agent.get("/wallet")).body.data.balancePaise).toBe(0);
    expect((await owner.agent.get("/owner/wallet")).body.data.balancePaise).toBe(0);
  });

  it("refuses test payments, new gateway payments, and anything signed with the development secret", async () => {
    const o = await selected();
    expect((await o.agent.post("/owner/subscription/fixed/pay").send({ subscriptionId: o.subscriptionId })).status).toBe(503);
    const payment = await openPayment(o.account.id, o.subscriptionId);
    const id = payment._id.toString();
    expect((await o.agent.post(`/owner/subscription/payments/${id}/test`).send({ outcome: "success" })).status).toBe(403);
    const verify = await o.agent.post(`/owner/subscription/payments/${id}/verify`).send({ providerPaymentId: "pay_forged_1", signature: devSign(`${payment.providerOrderId}|pay_forged_1`) });
    expect(verify.status).toBe(400);
    const body = JSON.stringify({ event: "payment.captured", orderId: payment.providerOrderId, paymentId: "pay_forged_2" });
    const hook = await request(app).post("/webhooks/payments").set("content-type", "application/json").set("x-signature", devSign(body)).send(body);
    expect(hook.status).toBe(401);
    expect((await SubscriptionPayment.findById(id))!.status).toBe("created");
    expect(await OwnerSubscription.countDocuments({ ownerId: o.account.id, status: "active" })).toBe(0);
    const current = (await o.agent.get("/owner/subscription/current")).body.data;
    expect(current).toMatchObject({ testPaymentsEnabled: false, paymentsConfigured: false });
  });

  it("a plan paid from a balance that is already there gets no mode, and is not counted as real", async () => {
    const o = await selected();
    // Money left in a wallet from before: the app cannot say whether it was ever real.
    await o.agent.get("/owner/wallet");
    await Wallet.updateOne({ userId: o.account.id }, { $set: { balancePaise: PRICE } });
    expect((await o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: o.subscriptionId })).status).toBe(201);
    expect((await SubscriptionPayment.collection.findOne({ ownerId: new mongoose.Types.ObjectId(o.account.id), status: "paid" }))!.mode).toBeUndefined();
    expect((await RevenueEntry.collection.findOne({ ownerId: new mongoose.Types.ObjectId(o.account.id) }))!.mode).toBeUndefined();
    const admin = await signIn(await createAccount({ role: "admin" }));
    const revenue = (await admin.get("/admin/subscriptions/revenue")).body.data;
    expect(revenue).toMatchObject({ balancePaise: 0, count: 0, simulated: { totalPaise: 0, count: 0 }, unclassified: { totalPaise: PRICE, count: 1 } });
  });
});
