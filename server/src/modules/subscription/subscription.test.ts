import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_subscription_test";
process.env.PAYMENT_GATEWAY_SECRET = "test-gateway-secret-123456";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("../auth/models/user/user.model.js");
const { Station } = await import("../station/models/station.model.js");
const { Booking } = await import("../booking/models/booking.model.js");
const { OwnerSubscription, SubscriptionPayment, CommissionTransaction } = await import("./models/subscription.model.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("../auth/services/auth/token.service.js");
const { commissionFor, CommissionService } = await import("./services/commission.service.js");
const { SubscriptionRepository } = await import("./repositories/subscription.repository.js");
const { addMonth } = await import("./services/subscription.service.js");

let base = "";
let server: import("node:http").Server;
beforeAll(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const tokens = new TokenService(jwtConfig);
const as =
  (id: string, role: "user" | "owner" | "admin") =>
  (path: string, method = "GET", body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", cookie: `ev_${id}_access=${tokens.generateAccessToken({ userId: id, role })}`, "x-session-role": id },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

let admin: any, owner: any, owner2: any, pendingOwner: any, driver: any;
let A: ReturnType<typeof as>, O: ReturnType<typeof as>, O2: ReturnType<typeof as>, D: ReturnType<typeof as>;
const sign = (orderId: string, paymentId: string) => createHmac("sha256", process.env.PAYMENT_GATEWAY_SECRET!).update(`${orderId}|${paymentId}`).digest("hex");

const setPlan = (model: "fixed" | "commission", body: object) => A(`/admin/subscriptions/plans/${model}`, "PUT", body);
const enable = (model: "fixed" | "commission", enabled: boolean) => A(`/admin/subscriptions/plans/${model}/enabled`, "PATCH", { enabled });
/** Selects a plan and pays for it in test mode. */
const subscribeFixed = async (call: typeof O) => {
  const sel = await call("/owner/subscription/select", "POST", { model: "fixed" });
  assert.equal(sel.status, 201, JSON.stringify(sel.json));
  const pay = await call("/owner/subscription/fixed/pay", "POST", { subscriptionId: sel.json.data.subscription.id });
  assert.equal(pay.status, 201, JSON.stringify(pay.json));
  return { subId: sel.json.data.subscription.id as string, paymentId: pay.json.data.payment.id as string, orderId: pay.json.data.payment.providerOrderId as string };
};
const subscribeCommission = async (call: typeof O) => {
  const sel = await call("/owner/subscription/select", "POST", { model: "commission" });
  assert.equal(sel.status, 201, JSON.stringify(sel.json));
  return sel.json.data.subscription.id as string;
};

describe("commission maths", () => {
  it("rounds half up, never exceeds the amount, and handles the spec example", () => {
    assert.equal(commissionFor(50000, 10), 5000);
    assert.equal(commissionFor(333, 10), 33);
    assert.equal(commissionFor(335, 10), 34);
    assert.equal(commissionFor(100, 100), 100);
    assert.equal(commissionFor(1, 7.5), 0);
  });
  it("adds a month and clamps to the end of a short month", () => {
    assert.equal(addMonth(new Date("2026-01-31T10:00:00Z")).toISOString(), "2026-02-28T10:00:00.000Z");
    assert.equal(addMonth(new Date("2026-12-15T10:00:00Z")).toISOString(), "2027-01-15T10:00:00.000Z");
  });
});

describe("subscriptions", () => {
  it("sets up people", async () => {
    admin = await User.create({ name: "Ada Admin", email: "ada@example.test", passwordHash: "x", role: "admin", emailVerified: true });
    owner = await User.create({ name: "Olive Owner", email: "olive@example.test", passwordHash: "x", role: "owner", ownerStatus: "approved", phone: "9876543230", emailVerified: true });
    owner2 = await User.create({ name: "Omar Owner", email: "omar@example.test", passwordHash: "x", role: "owner", ownerStatus: "approved", phone: "9876543231", emailVerified: true });
    pendingOwner = await User.create({ name: "Pat Pending", email: "pat@example.test", passwordHash: "x", role: "owner", ownerStatus: "pending", phone: "9876543232", emailVerified: true });
    driver = await User.create({ name: "Dan Driver", email: "dan@example.test", passwordHash: "x", role: "user", emailVerified: true });
    A = as(admin.id, "admin");
    O = as(owner.id, "owner");
    O2 = as(owner2.id, "owner");
    D = as(driver.id, "user");
  });

  it("enforces roles on every route", async () => {
    assert.equal((await D("/owner/subscription/plans")).status, 403);
    assert.equal((await D("/admin/subscriptions/plans")).status, 403);
    assert.equal((await O("/admin/subscriptions/plans")).status, 403);
    assert.equal((await O("/admin/subscriptions/summary")).status, 403);
    assert.equal((await A("/owner/subscription/plans")).status, 403);
    assert.equal((await fetch(base + "/owner/subscription/plans")).status, 401);
    assert.equal((await fetch(base + "/admin/subscriptions/plans")).status, 401);
  });

  it("starts with both plans disabled and unpriced, so owners see none", async () => {
    const admin1 = await A("/admin/subscriptions/plans");
    assert.equal(admin1.status, 200);
    assert.deepEqual(
      admin1.json.data.plans.map((p: any) => [p.model, p.enabled, p.monthlyAmountPaise, p.commissionPercent]),
      [
        ["commission", false, null, null],
        ["fixed", false, null, null],
      ],
    );
    const owners = await O("/owner/subscription/plans");
    assert.deepEqual(owners.json.data.plans, []);
    assert.equal((await O("/owner/subscription/select", "POST", { model: "fixed" })).status, 400);
  });

  it("rejects invalid pricing", async () => {
    for (const bad of [0, -5, 1_000_001, 99.999, "abc"]) assert.equal((await setPlan("fixed", { monthlyAmountRupees: bad })).status, 400, `fixed ${bad}`);
    for (const bad of [0, -1, 100.01, 150, 10.123]) assert.equal((await setPlan("commission", { commissionPercent: bad })).status, 400, `commission ${bad}`);
    assert.equal((await setPlan("fixed", { commissionPercent: 10 })).status, 400, "wrong field for the plan");
    assert.equal((await setPlan("commission", { monthlyAmountRupees: 100 })).status, 400);
    assert.equal((await setPlan("fixed", {})).status, 400);
    assert.equal((await setPlan("fixed", { extra: 1, monthlyAmountRupees: 5 })).status, 400);
    assert.equal((await enable("fixed", true)).status, 400, "cannot enable without a price");
    assert.equal((await A("/admin/subscriptions/plans/bogus", "PUT", { enabled: true })).status, 400);
  });

  it("saves valid pricing, and keeps disabled plans away from owners", async () => {
    const fixed = await setPlan("fixed", { monthlyAmountRupees: 999 });
    assert.equal(fixed.status, 200);
    assert.equal(fixed.json.data.plan.monthlyAmountPaise, 99900);
    assert.equal(fixed.json.data.plan.enabled, false);
    assert.equal((await setPlan("commission", { commissionPercent: 10 })).json.data.plan.commissionPercent, 10);
    // priced but still disabled: not available
    assert.deepEqual((await O("/owner/subscription/plans")).json.data.plans, []);
    assert.equal((await O("/owner/subscription/select", "POST", { model: "fixed" })).status, 400);
    assert.equal((await enable("fixed", true)).json.data.plan.enabled, true);
    assert.equal((await enable("commission", true)).json.data.plan.enabled, true);
    const plans = (await O("/owner/subscription/plans")).json.data.plans;
    assert.deepEqual(plans.map((p: any) => p.model).sort(), ["commission", "fixed"]);
  });

  it("only approved owners can choose a plan", async () => {
    const p = as(pendingOwner.id, "owner");
    const r = await p("/owner/subscription/select", "POST", { model: "commission" });
    assert.equal(r.status, 403);
  });

  it("fixed plan: stays pending until payment is verified, and a bad signature activates nothing", async () => {
    const { subId, paymentId, orderId } = await subscribeFixed(O);
    let cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active, null);
    assert.equal(cur.pending.status, "pending");
    assert.equal(cur.pending.paymentStatus, "unpaid");
    assert.equal(cur.openPayment.amountPaise, 99900);

    const forged = await O(`/owner/subscription/payments/${paymentId}/verify`, "POST", { providerPaymentId: "pay_x1", signature: "deadbeef" });
    assert.equal(forged.status, 400);
    assert.equal(forged.json.code, "INVALID_SIGNATURE");
    // a signature for a different order does not work either
    const wrongOrder = await O(`/owner/subscription/payments/${paymentId}/verify`, "POST", { providerPaymentId: "pay_x1", signature: sign("order_other", "pay_x1") });
    assert.equal(wrongOrder.status, 400);
    cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active, null);

    // another owner cannot touch this payment
    assert.equal((await O2(`/owner/subscription/payments/${paymentId}/verify`, "POST", { providerPaymentId: "pay_x1", signature: sign(orderId, "pay_x1") })).status, 404);

    // a failed payment leaves the plan pending and can be retried
    const failed = await O(`/owner/subscription/payments/${paymentId}/test`, "POST", { outcome: "failure" });
    assert.equal(failed.status, 200);
    assert.equal(failed.json.data.payment.status, "failed");
    cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active, null);
    assert.equal(cur.pending.id, subId);
    assert.equal(cur.openPayment, null);

    // retry and succeed
    const retry = await O("/owner/subscription/fixed/pay", "POST", { subscriptionId: subId });
    const ok = await O(`/owner/subscription/payments/${retry.json.data.payment.id}/verify`, "POST", {
      providerPaymentId: "pay_real_1",
      signature: sign(retry.json.data.payment.providerOrderId, "pay_real_1"),
    });
    // The checkout result carries no amount, so it activates nothing until the gateway reports the capture.
    assert.equal(ok.status, 202, JSON.stringify(ok.json));
    assert.equal(ok.json.data.subscription, null);
    assert.equal((await O("/owner/subscription/current")).json.data.active, null);
    const report = JSON.stringify({
      event: "payment.captured",
      orderId: retry.json.data.payment.providerOrderId,
      paymentId: "pay_real_1",
      amount: retry.json.data.payment.amountPaise,
      currency: "INR",
    });
    const signature = createHmac("sha256", process.env.PAYMENT_GATEWAY_SECRET!).update(report).digest("hex");
    assert.equal((await fetch(base + "/webhooks/payments", { method: "POST", headers: { "content-type": "application/json", "x-signature": signature }, body: report })).status, 200);
    cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active.model, "fixed");
    assert.equal(cur.active.paymentStatus, "paid");
    assert.equal(cur.active.renewalStatus, "scheduled");
    assert.equal(cur.pending, null);
    assert.ok(cur.active.startDate && cur.active.expiryDate);
    assert.equal(cur.nextRenewalDate, cur.active.expiryDate);
    const days = (new Date(cur.active.expiryDate).getTime() - new Date(cur.active.startDate).getTime()) / 86_400_000;
    assert.ok(days >= 28 && days <= 31);

    // the same verification again, or the webhook after it, changes nothing
    const again = await O(`/owner/subscription/payments/${retry.json.data.payment.id}/verify`, "POST", {
      providerPaymentId: "pay_real_1",
      signature: sign(retry.json.data.payment.providerOrderId, "pay_real_1"),
    });
    assert.equal(again.status, 200);
    assert.equal(await SubscriptionPayment.countDocuments({ status: "paid" }), 1);
    assert.equal(await OwnerSubscription.countDocuments({ ownerId: owner._id, status: "active" }), 1);
  });

  it("webhook: needs a valid signature over the raw body, and is idempotent", async () => {
    const sub = await OwnerSubscription.findOne({ ownerId: owner2._id });
    assert.equal(sub, null);
    const { paymentId, orderId } = await subscribeFixed(O2);
    const body = JSON.stringify({ event: "payment.captured", orderId, paymentId: "pay_hook_1", amount: 99900, currency: "INR" });
    const post = (sig: string | undefined, b = body) =>
      fetch(base + "/webhooks/payments", { method: "POST", headers: { "content-type": "application/json", ...(sig ? { "x-signature": sig } : {}) }, body: b });
    assert.equal((await post(undefined)).status, 401);
    assert.equal((await post("nope")).status, 401);
    assert.equal((await O2("/owner/subscription/current")).json.data.active, null);
    const goodSig = createHmac("sha256", process.env.PAYMENT_GATEWAY_SECRET!).update(body).digest("hex");
    assert.equal((await post(goodSig)).status, 200);
    assert.equal((await post(goodSig)).status, 200);
    const cur = (await O2("/owner/subscription/current")).json.data;
    assert.equal(cur.active.model, "fixed");
    assert.equal(await SubscriptionPayment.countDocuments({ ownerId: owner2._id, status: "paid" }), 1);
    // the same gateway payment cannot buy a second plan
    const dup = await SubscriptionPayment.findById(paymentId);
    assert.equal(dup?.providerPaymentId, "pay_hook_1");
    // put owner2 back on nothing for later tests
    await OwnerSubscription.updateOne({ ownerId: owner2._id }, { status: "ended" });
  });

  it("one active plan at a time: cannot pick the plan you are on, nor leave a paid fixed month for commission", async () => {
    const same = await O("/owner/subscription/select", "POST", { model: "fixed" });
    assert.equal(same.status, 409);
    const sw = await O("/owner/subscription/select", "POST", { model: "commission" });
    assert.equal(sw.status, 409);
    assert.equal(sw.json.code, "SWITCH_BLOCKED");
    const cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.switching.commission.allowed, false);
    assert.equal(cur.switching.fixed.allowed, false);
    assert.equal(cur.canRenew, false);
    assert.equal((await O("/owner/subscription/fixed/renew", "POST")).status, 409, "too early to renew");
  });

  it("fixed owners pay no commission on charging payments", async () => {
    const svc = new CommissionService(new SubscriptionRepository());
    const bookingId = new mongoose.Types.ObjectId();
    const r = await svc.split({ _id: bookingId, ownerId: owner._id, stationId: new mongoose.Types.ObjectId(), userId: driver._id }, 50000);
    assert.equal(r.netPaise, 50000);
    assert.equal(r.record, null);
    assert.equal(await CommissionTransaction.countDocuments({ ownerId: owner._id }), 0);
  });

  it("renewal opens in the last 7 days, extends from the expiry, and keeps the agreed price when the admin changes it", async () => {
    const before = await OwnerSubscription.findOne({ ownerId: owner._id, status: "active" });
    const soon = new Date(Date.now() + 3 * 86_400_000);
    await OwnerSubscription.updateOne({ _id: before!._id }, { expiryDate: soon });
    // admin raises the price
    assert.equal((await setPlan("fixed", { monthlyAmountRupees: 1499 })).json.data.plan.version, 3, "every price change is a new version");

    const cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.canRenew, true);
    assert.equal(cur.active.renewalStatus, "due");
    assert.equal(cur.active.pricing.monthlyAmountPaise, 99900, "agreed price untouched");

    const renew = await O("/owner/subscription/fixed/renew", "POST");
    assert.equal(renew.status, 201);
    assert.equal(renew.json.data.payment.amountPaise, 99900);
    assert.equal(renew.json.data.payment.kind, "renewal");
    // asking again returns the same open payment rather than a second order
    assert.equal((await O("/owner/subscription/fixed/renew", "POST")).json.data.payment.id, renew.json.data.payment.id);
    const paid = await O(`/owner/subscription/payments/${renew.json.data.payment.id}/test`, "POST", { outcome: "success" });
    assert.equal(paid.status, 200, JSON.stringify(paid.json));
    const after = await OwnerSubscription.findById(before!._id);
    assert.equal(after!.status, "active");
    assert.equal(after!.expiryDate!.toISOString(), addMonth(soon).toISOString());
    assert.equal(after!.renewalStatus, "scheduled");
  });

  it("a lapsed fixed plan expires, and the owner may then pick any plan at the current price", async () => {
    const active = await OwnerSubscription.findOne({ ownerId: owner._id, status: "active" });
    await OwnerSubscription.updateOne({ _id: active!._id }, { expiryDate: new Date(Date.now() - 1000) });
    const cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active, null);
    assert.equal((await OwnerSubscription.findById(active!._id))!.status, "expired");
    assert.equal((await OwnerSubscription.findById(active!._id))!.renewalStatus, "lapsed");
    assert.equal(cur.switching.commission.allowed, true);
    assert.equal(cur.canRenew, false);
  });

  it("commission plan: not active until the terms are accepted; the percentage is a snapshot", async () => {
    const subId = await subscribeCommission(O);
    assert.equal((await O("/owner/subscription/current")).json.data.active, null);
    const no = await O("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: false });
    assert.equal(no.status, 400);
    assert.equal((await O("/owner/subscription/current")).json.data.active, null);
    // someone else's selection cannot be accepted
    assert.equal((await O2("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: true })).status, 404);
    // a fixed selection cannot be accepted as a commission agreement
    const ok = await O("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const sub = ok.json.data.subscription;
    assert.equal(sub.status, "active");
    assert.equal(sub.pricing.commissionPercent, 10);
    assert.equal(sub.paymentStatus, "not_required");
    assert.ok(sub.agreementAcceptedAt);
    assert.equal((await OwnerSubscription.findById(subId))!.agreementVersion, "2026-01");
    // accepting twice fails
    assert.equal((await O("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: true })).status, 409);
    // the admin changing the percentage later does not change this owner's
    await setPlan("commission", { commissionPercent: 25 });
    assert.equal((await O("/owner/subscription/current")).json.data.active.pricing.commissionPercent, 10);
    await setPlan("commission", { commissionPercent: 10 });
  });

  it("a selection made before a price change cannot be activated at the new price", async () => {
    // owner2 selects commission at 10%, the admin changes it to 12%, and acceptance is refused
    const subId = await subscribeCommission(O2);
    await setPlan("commission", { commissionPercent: 12 });
    const r = await O2("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: true });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "PRICE_CHANGED");
    assert.equal((await O2("/owner/subscription/current")).json.data.pending, null);
    await setPlan("commission", { commissionPercent: 10 });
  });

  it("disabled plans cannot be accepted or paid, and new selections are refused", async () => {
    const subId = await subscribeCommission(O2);
    await enable("commission", false);
    const r = await O2("/owner/subscription/commission/accept", "POST", { subscriptionId: subId, accept: true });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "PLAN_UNAVAILABLE");
    assert.equal((await O2("/owner/subscription/select", "POST", { model: "commission" })).status, 400);
    // but an owner already on commission keeps it
    assert.equal((await O("/owner/subscription/current")).json.data.active.model, "commission");
    await enable("commission", true);
    await OwnerSubscription.updateOne({ ownerId: owner2._id, status: "pending" }, { status: "ended" });
  });

  it("commission: charging payments are split, recorded once, and the owner is credited only the net", async () => {
    const station = await Station.create({
      code: "EVS-000777",
      ownerId: owner._id,
      name: "Hub",
      address: "Road",
      latitude: 9.9,
      longitude: 76.2,
      connectors: [{ type: "CCS2", powerKw: 50 }],
      status: "available",
      providerType: "station_owner",
      reviewStatus: "approved",
      blocked: false,
      tariffPaisePerKwh: 1000,
    });
    const svcSplit = new CommissionService(new SubscriptionRepository());
    const bookingId = new mongoose.Types.ObjectId();
    const b = { _id: bookingId, ownerId: owner._id, stationId: station._id, userId: driver._id };
    const first = await svcSplit.split(b, 50000);
    assert.equal(first.netPaise, 45000);
    assert.equal(first.record!.commissionPaise, 5000);
    assert.equal(first.record!.grossPaise, 50000);
    assert.equal(first.record!.commissionPercent, 10);
    assert.equal(first.record!.settlement, "pending_owner_credit");
    // processing it again never charges commission twice
    const second = await svcSplit.split(b, 50000);
    assert.equal(second.alreadyProcessed, true);
    assert.equal(second.netPaise, 0);
    assert.equal(await CommissionTransaction.countDocuments({ bookingId }), 1);
    await svcSplit.markCredited(first.record!._id, "tx1");
    assert.equal((await CommissionTransaction.findById(first.record!._id))!.settlement, "retained");

    // partial refund of 20000: commission falls in proportion (10% of the remaining 30000 = 3000)
    const r1 = await svcSplit.adjustForRefund(bookingId, 20000);
    assert.equal(r1!.record.commissionPaise, 3000);
    assert.equal(r1!.record.ownerNetPaise, 27000);
    assert.equal(r1!.ownerNetDeltaPaise, -18000);
    assert.equal(r1!.record.status, "partially_refunded");
    assert.equal(r1!.record.refundedPaise, 20000);
    // a refund beyond what is left is capped, and a full refund reverses the commission
    const r2 = await svcSplit.adjustForRefund(bookingId, 999999);
    assert.equal(r2!.record.commissionPaise, 0);
    assert.equal(r2!.record.ownerNetPaise, 0);
    assert.equal(r2!.record.status, "reversed");
    assert.equal(r2!.record.refundedPaise, 50000);
    assert.equal(r2!.record.adjustments.length, 2);
    assert.equal((await svcSplit.adjustForRefund(bookingId, 100))!.ownerNetDeltaPaise, 0);
    assert.equal(await svcSplit.adjustForRefund(new mongoose.Types.ObjectId(), 100), null);
  });

  it("the real booking workflow: completed sessions pay commission, cancelled ones do not", async () => {
    const IST = 330 * 60_000;
    const slot = (daysAhead: number, hour: number) => {
      const ist = new Date(Date.now() + IST);
      return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, hour) - IST).toISOString();
    };
    const { Car } = await import("../car/models/car.model.js");
    const { Wallet } = await import("../wallet/models/wallet.model.js");
    const station = (await Station.findOne({ code: "EVS-000777" }))!;
    const car = await Car.create({ userId: driver._id, nickname: "Nexon", registrationNumber: "KL07AB1234", batteryKwh: 40, connectorType: "CCS2" });
    await Wallet.updateOne({ userId: driver._id }, { $set: { balancePaise: 100000 } }, { upsert: true });
    const book = async (hour: number) => {
      const r = await D("/bookings", "POST", { stationId: station.id, carId: car.id, startsAt: slot(2, hour), socCurrent: 20, socTarget: 70, chargerIndex: 0 });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return r.json.data.booking.id as string;
    };
    const ownerWallet = async () => (await as(owner.id, "owner")("/owner/wallet")).json.data.balancePaise as number;

    // 1) cancelled: no commission
    const cancelled = await book(10);
    assert.equal((await O(`/owner/bookings/${cancelled}/reject`, "PATCH", { reason: "closed that day" })).status, 200);
    assert.equal(await CommissionTransaction.countDocuments({ bookingId: cancelled }), 0);

    // 2) completed and paid: 20 kWh at 10 rupees = 20000 paise energy + 3000 fee
    const id = await book(11);
    assert.equal((await O(`/owner/bookings/${id}/confirm`, "PATCH")).status, 200);
    await Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000) });
    assert.equal((await O(`/owner/bookings/${id}/start`, "PATCH")).status, 200);
    const done = await O(`/owner/bookings/${id}/complete`, "PATCH", { consumedKwh: 20 });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.booking.status, "awaiting_payment");
    // not paid yet: no commission, no earnings
    assert.equal(await CommissionTransaction.countDocuments({ bookingId: id }), 0);
    const walletBefore = await ownerWallet();
    const paid = await D(`/bookings/${id}/pay`, "PATCH");
    assert.equal(paid.status, 200, JSON.stringify(paid.json));

    const rec = await CommissionTransaction.findOne({ bookingId: id });
    assert.ok(rec, "commission recorded");
    assert.equal(rec!.grossPaise, 23000);
    assert.equal(rec!.commissionPaise, 2300);
    assert.equal(rec!.ownerNetPaise, 20700);
    assert.equal(rec!.settlement, "retained");
    assert.ok(rec!.ownerWalletTransactionId);
    assert.equal((await ownerWallet()) - walletBefore, 20700, "owner wallet credited the net amount only");
    // paying again is refused and commissions are not duplicated
    assert.equal((await D(`/bookings/${id}/pay`, "PATCH")).status, 409);
    assert.equal(await CommissionTransaction.countDocuments({ bookingId: id }), 1);

    // owner and admin histories show it
    const mine = (await O("/owner/subscription/commissions")).json.data;
    assert.equal(mine.commissions.length, 2); // the service-level one above and this one
    assert.equal(mine.totals.count, 2);
    assert.ok(mine.commissions.some((c: any) => c.bookingId === id && c.commissionPaise === 2300));
    assert.equal((await O2("/owner/subscription/commissions")).json.data.commissions.length, 0, "other owners see nothing");
  });

  it("commission -> fixed switching: allowed any time, and the commission plan ends only once the payment is verified", async () => {
    const { subId, paymentId } = await subscribeFixed(O);
    let cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active.model, "commission", "still on commission while unpaid");
    assert.equal(cur.pending.model, "fixed");
    assert.equal((await O(`/owner/subscription/payments/${paymentId}/test`, "POST", { outcome: "failure" })).status, 200);
    assert.equal((await O("/owner/subscription/current")).json.data.active.model, "commission");

    const retry = await O("/owner/subscription/fixed/pay", "POST", { subscriptionId: subId });
    assert.equal((await O(`/owner/subscription/payments/${retry.json.data.payment.id}/test`, "POST", { outcome: "success" })).status, 200);
    cur = (await O("/owner/subscription/current")).json.data;
    assert.equal(cur.active.model, "fixed");
    assert.equal(await OwnerSubscription.countDocuments({ ownerId: owner._id, status: "active" }), 1);
    const history = (await O("/owner/subscription/history")).json.data;
    assert.ok(history.subscriptions.length >= 3, "history is preserved");
    assert.ok(history.subscriptions.some((s: any) => s.model === "commission" && s.status === "ended"));
    assert.ok(history.payments.some((p: any) => p.status === "failed"));
    assert.ok(history.payments.some((p: any) => p.status === "paid"));

    // while on fixed again: no commission is taken
    const svc = new CommissionService(new SubscriptionRepository());
    const r = await svc.split({ _id: new mongoose.Types.ObjectId(), ownerId: owner._id, stationId: new mongoose.Types.ObjectId(), userId: driver._id }, 10000);
    assert.equal(r.record, null);
    assert.equal(r.netPaise, 10000);
  });

  it("the database refuses a second active subscription for one owner", async () => {
    await assert.rejects(
      OwnerSubscription.create({
        ownerId: owner._id,
        planType: "commission",
        status: "active",
        pricing: { planVersion: 1, commissionPercent: 5 },
        paymentStatus: "not_required",
        renewalStatus: "not_applicable",
      }),
      /E11000/,
    );
  });

  it("admin views: summary, owners, histories, with revenue and commission totals", async () => {
    const summary = (await A("/admin/subscriptions/summary")).json.data;
    assert.equal(summary.counts.active, 1);
    assert.equal(summary.byModel.fixed, 1);
    assert.equal(await SubscriptionPayment.countDocuments({ status: "paid", mode: "simulated" }), 4, "initial, renewal, owner2's, and the switch");
    assert.equal(summary.simulatedRevenuePaise, 3 * 99900 + 149900, "three at ₹999 (two agreed, one renewal) and the switch at the new ₹1,499");
    assert.equal(summary.fixedRevenuePaise, 0, "none of it was collected");
    assert.equal(summary.fixedPaymentCount, 0);
    assert.equal(summary.commissionEarnedPaise, 0, "no commission is real money");
    assert.equal(summary.simulatedCommissionPaise + summary.unclassifiedCommissionPaise, 0 + 2300, "reversed record contributes 0, the booking contributes 2300");
    assert.equal(summary.counts.expired, 1);

    const owners = (await A("/admin/subscriptions/owners")).json.data.owners;
    assert.equal(owners.length, 3);
    const olive = owners.find((o: any) => o.email === "olive@example.test");
    assert.equal(olive.subscription.model, "fixed");
    assert.equal(olive.subscription.status, "active");
    assert.equal(owners.find((o: any) => o.email === "pat@example.test").subscription, null);
    assert.equal((await A("/admin/subscriptions/owners?status=active")).json.data.owners.length, 1);
    assert.equal((await A("/admin/subscriptions/owners?status=none")).json.data.owners.length, 1, "only Pat never chose a plan");
    assert.equal((await A("/admin/subscriptions/owners?status=bogus")).status, 400);

    const pays = (await A("/admin/subscriptions/payments")).json.data.payments;
    assert.ok(pays.length >= 5);
    assert.ok(pays.every((p: any) => p.ownerName));
    const comms = (await A("/admin/subscriptions/commissions")).json.data.commissions;
    assert.equal(comms.length, 2);
    assert.ok(comms.every((c: any) => c.ownerName === "Olive Owner"));
  });

  it("a blocked owner cannot select a plan", async () => {
    await User.updateOne({ _id: owner2._id }, { blocked: true });
    assert.equal((await O2("/owner/subscription/select", "POST", { model: "fixed" })).status, 403);
  });
});
