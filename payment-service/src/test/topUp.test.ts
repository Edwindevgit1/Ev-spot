/*
 * Adding money through Razorpay: the real routes, the real wallet service beside them, and a stand-in for Razorpay. Money must
 * reach the wallet exactly once for a payment that was taken, whoever reports it, and never for one that was not.
 */
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDependencies } from "../config/dependencies";
import { GatewayCaptureReview } from "../models/payment.model";
import { NotificationOutbox } from "../models/notificationOutbox.model";
import { WalletTopUp } from "../models/walletTopUp.model";
import { WalletClient } from "../services/clients/wallet.client";
import { FakeRazorpay } from "./fakeRazorpay";
import { type Agent, objectId, setupIntegration } from "./integration";

const KEY_ID = "rzp_test_integration";
const KEY_SECRET = "integration-key-secret";
const WEBHOOK_SECRET = "integration-webhook-secret";
const razorpay = new FakeRazorpay(KEY_ID, KEY_SECRET, WEBHOOK_SECRET);
Object.assign(process.env, { RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET, RAZORPAY_API_URL: await razorpay.listen() });

const { app, signedIn, wallet } = await setupIntegration("evspot_topup_test", { wallet: true });
beforeAll(async () => void (await WalletTopUp.init()));
afterAll(() => razorpay.close());
afterEach(() => {
  razorpay.broken = undefined;
  vi.restoreAllMocks();
});

const start = async (agent: Agent, amountRupees = 500) => {
  const res = await agent.post("/payments/topups").send({ amountRupees });
  expect(res.status).toBe(201);
  return res.body.data as { id: string; orderId: string; amountPaise: number; currency: string; keyId: string };
};
const confirm = async (agent: Agent, id: string, result: { paymentId: string; signature: string }) => await agent.post(`/payments/topups/${id}/confirm`).send(result);
const report = async ({ body, signature }: { body: string; signature?: string }) => {
  const call = request(app).post("/webhooks/topups").set("content-type", "application/json");
  return await (signature === undefined ? call : call.set("x-razorpay-signature", signature)).send(body);
};
const balance = async (userId: string): Promise<number> => (await wallet.Wallet.findOne({ userId }))?.balancePaise ?? 0;
const lines = async (userId: string): Promise<number> => await wallet.WalletTransaction.countDocuments({ userId, type: "topup" });
/** One pass of the sweep, as if every order's time to be looked at had come. */
const sweep = async () => {
  await WalletTopUp.updateMany({ checkAt: { $exists: true } }, { $set: { checkAt: new Date(0) } });
  return await getDependencies().topUpService.recover();
};
const noticesOf = async (userId: string) => (await NotificationOutbox.find({ userId })).map((n) => n.body);

describe("starting a top-up", () => {
  it("opens an order for the amount and gives the browser only what Razorpay's window needs", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent, 300);
    expect(order).toEqual({ id: expect.stringMatching(/^[a-f\d]{24}$/), orderId: expect.stringMatching(/^order_/), amountPaise: 30_000, currency: "INR", keyId: KEY_ID });
    expect(razorpay.orders.get(order.orderId)).toMatchObject({ amount: 30_000, currency: "INR", receipt: order.id });
    expect(await WalletTopUp.findById(order.id)).toMatchObject({ status: "created", mode: "simulated" });
    expect(await balance(account.id)).toBe(0);
    expect((await agent.get("/payments/topups")).body.data).toEqual({ enabled: true, testMode: true });
  });

  it("is for signed-in drivers and owners, and for whole amounts from ₹10 to ₹10,000", async () => {
    expect((await request(app).get("/payments/topups")).status).toBe(401);
    expect((await request(app).post("/payments/topups").send({ amountRupees: 100 })).status).toBe(401);
    expect((await (await signedIn({ role: "admin" })).agent.post("/payments/topups").send({ amountRupees: 100 })).status).toBe(403);
    expect((await (await signedIn({ blocked: true })).agent.post("/payments/topups").send({ amountRupees: 100 })).status).toBe(403);
    const { agent } = await signedIn();
    for (const amountRupees of [9, 10_001, 10.5, -10, "100", null]) expect((await agent.post("/payments/topups").send({ amountRupees })).status, String(amountRupees)).toBe(400);
    expect((await agent.post("/payments/topups").send({ amountRupees: 100, userId: objectId() })).status).toBe(400);
  });

  it("says so when Razorpay does not answer, and keeps nothing", async () => {
    const { agent, account } = await signedIn();
    for (const status of [500, 401, 404]) {
      razorpay.broken = status;
      expect((await agent.post("/payments/topups").send({ amountRupees: 100 })).status).toBe(503);
    }
    expect(await WalletTopUp.countDocuments({ userId: account.id })).toBe(0);
  });
});

describe("a payment that the browser reports", () => {
  it("is added to a driver's and an owner's wallet once, however often it is reported", async () => {
    for (const role of ["user", "owner"] as const) {
      const { agent, account } = await signedIn({ role });
      const order = await start(agent);
      const paid = razorpay.pay(order.orderId);
      const answers = await Promise.all(Array.from({ length: 8 }, () => confirm(agent, order.id, paid)));
      for (const res of answers) expect(res).toMatchObject({ status: 200, body: { data: { credited: true } } });
      expect(await balance(account.id)).toBe(50_000);
      expect(await lines(account.id)).toBe(1);
      expect(await WalletTopUp.findById(order.id)).toMatchObject({ status: "credited", providerPaymentId: paid.paymentId });
      // They are looking at the page that says so.
      expect(await noticesOf(account.id)).toEqual([]);
    }
  });

  it("takes a payment that was only authorized before adding it", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent, 200);
    const paid = razorpay.pay(order.orderId, { status: "authorized" });
    expect((await confirm(agent, order.id, paid)).status).toBe(200);
    expect(razorpay.payments.get(paid.paymentId)!.status).toBe("captured");
    expect(await balance(account.id)).toBe(20_000);
  });

  it("adds nothing for a wrong signature, somebody else's order, or a payment of another order", async () => {
    const [me, other] = [await signedIn(), await signedIn()];
    const order = await start(me.agent);
    const paid = razorpay.pay(order.orderId);
    expect((await confirm(me.agent, order.id, { ...paid, signature: "0".repeat(64) })).body.code).toBe("INVALID_SIGNATURE");
    expect((await confirm(me.agent, order.id, { ...paid, paymentId: "pay_other" })).body.code).toBe("INVALID_SIGNATURE");
    expect((await confirm(other.agent, order.id, paid)).status).toBe(404);
    const cheap = await start(me.agent, 10);
    expect((await confirm(me.agent, order.id, razorpay.pay(cheap.orderId))).body.code).toBe("INVALID_SIGNATURE");
    expect(await balance(me.account.id)).toBe(0);
  });

  it("adds nothing for a payment that failed or that Razorpay says is of another amount", async () => {
    const { agent, account } = await signedIn();
    const failed = await start(agent);
    expect((await confirm(agent, failed.id, razorpay.pay(failed.orderId, { status: "failed" }))).status).toBe(202);
    const short = await start(agent);
    const paid = razorpay.pay(short.orderId, { amount: 100 });
    await confirm(agent, short.id, paid);
    expect(await balance(account.id)).toBe(0);
    expect(await GatewayCaptureReview.findOne({ providerPaymentId: paid.paymentId })).toMatchObject({ reason: "amount_mismatch", amountPaise: 100 });
  });

  it("follows by itself, with a notice, when Razorpay or the wallet service was away", async () => {
    const { agent, account } = await signedIn();
    const first = await start(agent, 100);
    const paid = razorpay.pay(first.orderId);
    razorpay.broken = 500;
    expect(await confirm(agent, first.id, paid)).toMatchObject({ status: 202, body: { data: { credited: false } } });
    expect(await sweep()).toMatchObject({ finished: 0 });
    razorpay.broken = undefined;

    const second = await start(agent, 200);
    const away = vi.spyOn(WalletClient.prototype, "topUpOnce").mockRejectedValue(new Error("away"));
    expect((await confirm(agent, second.id, razorpay.pay(second.orderId))).status).toBe(202);
    expect(await WalletTopUp.findById(second.id)).toMatchObject({ status: "captured" });
    expect(await balance(account.id)).toBe(0);
    away.mockRestore();

    await sweep();
    expect(await balance(account.id)).toBe(30_000);
    expect((await noticesOf(account.id)).sort()).toEqual(["₹100 was added to your wallet.", "₹200 was added to your wallet."]);
    await sweep();
    expect(await balance(account.id)).toBe(30_000);
  });

  it("is added once when the wallet did it but its answer was lost", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent, 100);
    const real = WalletClient.prototype.topUpOnce;
    const lost = vi.spyOn(WalletClient.prototype, "topUpOnce").mockImplementation(async function (this: WalletClient, ...args) {
      await real.apply(this, args);
      throw new Error("lost");
    });
    expect((await confirm(agent, order.id, razorpay.pay(order.orderId))).status).toBe(202);
    lost.mockRestore();
    await sweep();
    expect(await balance(account.id)).toBe(10_000);
    expect(await lines(account.id)).toBe(1);
  });
});

describe("Razorpay's own report", () => {
  it("adds the money without the browser, once, whatever else reports it", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent);
    const paid = razorpay.pay(order.orderId);
    const hook = razorpay.webhook(paid.paymentId);
    const statuses = await Promise.all([report(hook), report(hook), confirm(agent, order.id, paid), report(hook), confirm(agent, order.id, paid)]);
    expect(statuses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    await sweep();
    expect(await balance(account.id)).toBe(50_000);
    expect(await lines(account.id)).toBe(1);
  });

  it("is refused without the right signature, even over a changed body", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent);
    const hook = razorpay.webhook(razorpay.pay(order.orderId).paymentId);
    expect((await report({ body: hook.body })).status).toBe(401);
    expect((await report({ ...hook, signature: "0".repeat(64) })).status).toBe(401);
    expect((await report({ ...hook, body: hook.body.replace("50000", "50001") })).status).toBe(401);
    expect(await balance(account.id)).toBe(0);
  });

  it("is reported again when the money could not be added, and says nothing of other events", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent);
    const paid = razorpay.pay(order.orderId);
    expect((await report(razorpay.webhook(paid.paymentId, "payment.failed"))).status).toBe(200);
    expect(await balance(account.id)).toBe(0);
    vi.spyOn(WalletClient.prototype, "topUpOnce").mockRejectedValueOnce(new Error("away"));
    expect((await report(razorpay.webhook(paid.paymentId))).status).toBe(500);
    expect((await report(razorpay.webhook(paid.paymentId))).status).toBe(200);
    expect(await balance(account.id)).toBe(50_000);
  });

  it("is kept for a person when nothing here can use the payment", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent);
    const [first, second] = [razorpay.pay(order.orderId), razorpay.pay(order.orderId)];
    for (const p of [first, second]) expect((await report(razorpay.webhook(p.paymentId))).status).toBe(200);
    expect(await balance(account.id)).toBe(50_000);
    expect(await GatewayCaptureReview.findOne({ providerPaymentId: second.paymentId })).toMatchObject({ reason: "payment_id_used" });
    await WalletTopUp.deleteOne({ _id: order.id });
    expect((await report(razorpay.webhook(first.paymentId))).status).toBe(200);
    expect(await GatewayCaptureReview.findOne({ providerPaymentId: first.paymentId })).toMatchObject({ reason: "unknown_order" });
  });
});

describe("orders that nobody reported", () => {
  it("finds a payment whose tab was closed, taking it when it was only authorized", async () => {
    const { agent, account } = await signedIn();
    const [taken, authorized] = [await start(agent, 100), await start(agent, 200)];
    razorpay.pay(taken.orderId, { status: "failed" });
    razorpay.pay(taken.orderId);
    razorpay.pay(authorized.orderId, { status: "authorized" });
    await sweep();
    expect(await balance(account.id)).toBe(30_000);
    expect(await noticesOf(account.id)).toHaveLength(2);
  });

  it("asks less and less often, gives up after days, and still takes a late report", async () => {
    const { agent, account } = await signedIn();
    const order = await start(agent);
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      await sweep();
      waits.push(Math.round(((await WalletTopUp.findById(order.id))!.checkAt!.getTime() - Date.now()) / 60_000));
    }
    expect(waits).toEqual([5, 15, 60, 360, 1440, 4320]);
    await sweep();
    expect((await WalletTopUp.findById(order.id))!.toObject()).toMatchObject({ status: "abandoned" });
    const asked = razorpay.calls.length;
    await sweep();
    expect(razorpay.calls.filter((c, i) => i >= asked && c.includes(order.orderId))).toEqual([]);
    expect((await report(razorpay.webhook(razorpay.pay(order.orderId).paymentId))).status).toBe(200);
    expect(await balance(account.id)).toBe(50_000);
  });
});
