/*
 * The payment sweep when some obligations can never succeed: they back off, they are recorded, and they never hold up
 * unrelated ones. Throwaway MongoDB. Sessions are inserted directly in the state a dead payment attempt leaves.
 */
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";
import type { SweepFailure } from "../../shared/utils/sweepFailure";

await setupIntegration("evspot_sweep_reliability_test");
const { WalkIn } = await import("../walkin/models/walkIn.model");
const { Wallet } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { SWEEP_BATCH, PAYOUT_RETRY_BASE_MS, PAYOUT_RETRY_MAX_MS } = await import("./energyPayment.constants");
const { Booking } = await import("../booking/models/booking.model");
const { bookingService } = await import("../../test/dependencies");
const { EnergyPaymentReconciler } = await import("./energyPaymentReconciler");
const { OrphanReconciler } = await import("../booking/jobs/orphanReconciler");
const { ExpiryReconciler } = await import("../booking/jobs/expiryReconciler");
const { listPendingObligations } = await import("./pendingObligations");
const { failureReason, STUCK_ATTEMPTS } = await import("../../shared/utils/sweepFailure");
const { BookingRepository } = await import("../booking/repositories/booking.repository");

const MINUTE = 60_000;
const engine = (later = 0) =>
  new EnergyPaymentService(
    [bookingAdapter, walkInAdapter],
    new WalletService(new WalletRepository(), true),
    new CommissionService(new SubscriptionRepository()),
    vi.fn().mockResolvedValue(undefined),
    {
      now: () => new Date(Date.now() + later),
    },
  );

/** A walk-in whose payment attempt died holding the claim, `ago` ms ago. No money moved. */
async function deadClaim(ago: number): Promise<{ id: mongoose.Types.ObjectId; userId: string; token: string }> {
  const _id = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const token = randomUUID();
  await WalkIn.collection.insertOne({
    _id,
    userId,
    ownerId: new mongoose.Types.ObjectId(),
    stationId: new mongoose.Types.ObjectId(),
    status: "awaiting_payment",
    active: true,
    occupiesCharger: false,
    consumedPaise: 1000,
    payment: { state: "processing", claimToken: token, gen: 1, claimedAt: new Date(Date.now() - ago), amountPaise: 1000 },
  });
  return { id: _id, userId: userId.toString(), token };
}
const paymentOf = async (id: mongoose.Types.ObjectId) => (await WalkIn.collection.findOne({ _id: id }))!.payment as Record<string, unknown>;

/** These drivers' wallets can never be written, so releasing their claims always fails. */
function unwritable(userIds: string[]): void {
  const broken = new Set(userIds);
  const real = WalletRepository.prototype.fenceEnergyDebit;
  vi.spyOn(WalletRepository.prototype, "fenceEnergyDebit").mockImplementation(function (this: InstanceType<typeof WalletRepository>, userId, ...rest) {
    return broken.has(userId) ? Promise.reject(new Error("this wallet cannot be written")) : real.call(this, userId, ...rest);
  });
}

beforeEach(async () => {
  await Promise.all([WalkIn.deleteMany({}), Wallet.deleteMany({}), Booking.deleteMany({})]);
});
afterEach(() => vi.restoreAllMocks());

describe("permanently failing payment claims", () => {
  it("never hold up a newer one, however many passes run", async () => {
    const failing = await Promise.all(Array.from({ length: SWEEP_BATCH + 5 }, (_, i) => deadClaim(60 * MINUTE - i)));
    const healthy = await deadClaim(5 * MINUTE);
    unwritable(failing.map((f) => f.userId));
    // Three passes, a second apart: the failing ones are older and there are more of them than one pass takes.
    for (let pass = 0; pass < 3; pass++) await engine(pass * 1000).sweep();
    expect((await paymentOf(healthy.id)).state).toBe("due");
  });

  it("are recorded with a reason, back off, and keep the claim's fencing untouched", async () => {
    const dead = await deadClaim(10 * MINUTE);
    unwritable([dead.userId]);
    const failures: SweepFailure[] = [];
    await engine().sweep((f) => failures.push(f));
    const first = await paymentOf(dead.id);
    expect(first).toMatchObject({ state: "processing", claimToken: dead.token, gen: 1, recoveryAttempts: 1, lastError: "Error: this wallet cannot be written" });
    expect((first.nextRecoveryAt as Date).getTime() - (first.lastRecoveryAt as Date).getTime()).toBe(PAYOUT_RETRY_BASE_MS);
    expect(failures).toEqual([{ entity: "walk_in", id: dead.id.toString(), obligation: "payment_claim", attempts: 1, reason: "Error: this wallet cannot be written" }]);

    // Not due: a new engine, as after a restart, reads the delay from the database and leaves it alone.
    expect(await engine(1000).sweep()).toEqual({ resumed: 0, released: 0, payouts: 0, failed: 0 });
    // Due: tried again, waiting twice as long; the delay is capped, and it is never given up or marked done.
    let later = 0;
    for (let n = 2; n <= 8; n++) {
      later += PAYOUT_RETRY_MAX_MS + 1000;
      await engine(later).sweep();
    }
    const stuck = await paymentOf(dead.id);
    expect(stuck).toMatchObject({ state: "processing", recoveryAttempts: 8 });
    expect((stuck.nextRecoveryAt as Date).getTime() - (stuck.lastRecoveryAt as Date).getTime()).toBe(PAYOUT_RETRY_MAX_MS);
    expect((stuck.recoverySince as Date).getTime()).toBe((first.recoverySince as Date).getTime());

    // The fault goes away: the next due pass releases it and nothing of the failure remains.
    vi.restoreAllMocks();
    expect(await engine(later + PAYOUT_RETRY_MAX_MS + 1000).sweep()).toMatchObject({ released: 1, failed: 0 });
    expect(await paymentOf(dead.id)).toEqual({ state: "due", gen: 1, amountPaise: 1000 });
  });

  it("are tried by one worker per turn when many sweep at once", async () => {
    const failing = await deadClaim(10 * MINUTE);
    const healthy = await deadClaim(5 * MINUTE);
    unwritable([failing.userId]);
    const totals = await Promise.all(Array.from({ length: 8 }, () => engine().sweep()));
    expect(totals.reduce((n, t) => n + t.released, 0)).toBe(1);
    expect(totals.reduce((n, t) => n + t.failed, 0)).toBe(1);
    expect((await paymentOf(failing.id)).recoveryAttempts).toBe(1);
    expect((await paymentOf(healthy.id)).state).toBe("due");
  });
});

/** A completed walk-in whose owner has not been paid. */
async function owedPayout(): Promise<{ id: mongoose.Types.ObjectId; ownerId: string }> {
  const _id = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  await WalkIn.collection.insertOne({
    _id,
    userId: new mongoose.Types.ObjectId(),
    ownerId,
    stationId: new mongoose.Types.ObjectId(),
    status: "completed",
    active: false,
    occupiesCharger: false,
    completedAt: new Date(Date.now() - 30 * MINUTE),
    payout: { state: "pending", grossPaise: 1000, netPaise: 1000, attempts: 0, nextAttemptAt: new Date(Date.now() - 1000) },
  });
  return { id: _id, ownerId: ownerId.toString() };
}

describe("a payout that keeps failing", () => {
  it("stays pending with its reason, does not block another, and forgets the failure once paid", async () => {
    const bad = await owedPayout();
    const good = await owedPayout();
    const real = WalletRepository.prototype.creditEnergyOnce;
    vi.spyOn(WalletRepository.prototype, "creditEnergyOnce").mockImplementation(function (this: InstanceType<typeof WalletRepository>, userId, ...rest) {
      return userId === bad.ownerId ? Promise.reject(new Error("this wallet cannot be written")) : real.call(this, userId, ...rest);
    });
    const failures: SweepFailure[] = [];
    expect(await engine().sweep((f) => failures.push(f))).toMatchObject({ payouts: 1, failed: 1 });
    expect((await WalkIn.collection.findOne({ _id: good.id }))!.payout.state).toBe("done");
    expect((await WalkIn.collection.findOne({ _id: bad.id }))!.payout).toMatchObject({ state: "pending", attempts: 1, lastError: "Error: this wallet cannot be written" });
    expect(failures).toMatchObject([{ obligation: "owner_payout", attempts: 1 }]);
    vi.restoreAllMocks();
    await engine(PAYOUT_RETRY_MAX_MS).sweep();
    const paid = (await WalkIn.collection.findOne({ _id: bad.id }))!.payout;
    expect(paid.state).toBe("done");
    expect(paid.lastError).toBeUndefined();
  });

  it("an unsettled marker that keeps failing does not fill every pass", async () => {
    const rows = await Promise.all(Array.from({ length: SWEEP_BATCH + 1 }, () => owedPayout()));
    await WalkIn.collection.updateMany({}, { $set: { "payout.state": "done", "payout.settleMarkers": true } });
    const sorted = rows.map((r) => r.id).sort((a, b) => a.toString().localeCompare(b.toString()));
    const last = sorted[sorted.length - 1]!;
    const real = WalletRepository.prototype.settleEnergyMarker;
    vi.spyOn(WalletRepository.prototype, "settleEnergyMarker").mockImplementation(function (this: InstanceType<typeof WalletRepository>, userId, key) {
      return key.includes(last.toString()) ? real.call(this, userId, key) : Promise.reject(new Error("cannot be tidied"));
    });
    const sweeper = engine();
    await sweeper.sweep();
    await sweeper.sweep();
    expect((await WalkIn.collection.findOne({ _id: last }))!.payout.settleMarkers).toBeUndefined();
  });
});

const HOUR = 60 * MINUTE;
let slot = 0;
/** A web booking as stored, inserted directly. `startedAgo` > 0 means its slot has begun. */
async function booking(o: { status?: string; startedAgo?: number; extra?: Record<string, unknown> } = {}) {
  const _id = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const startsAt = new Date(Date.now() - (o.startedAgo ?? HOUR) - ++slot);
  await Booking.collection.insertOne({
    _id,
    userId,
    ownerId: new mongoose.Types.ObjectId(),
    stationId: new mongoose.Types.ObjectId(),
    stationName: "Hub",
    carLabel: "Kona",
    startsAt,
    endsAt: new Date(startsAt.getTime() + HOUR),
    status: o.status ?? "pending",
    holdsSlot: true,
    chargerIndex: slot,
    amountPaise: 3000,
    bookingFeePaise: 3000,
    energyPaise: 0,
    energyKwh: 10,
    paymentStatus: "paid",
    issues: [],
    ...(o.extra ?? {}),
  });
  return { id: _id.toString(), userId: userId.toString() };
}
const row = async (id: string) => (await Booking.findById(id).lean())!;
const balanceOf = async (userId: string) => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const asked = { cancellationRequest: { reason: "Plans changed", requestedAt: new Date() } };

describe("scheduled expiry", () => {
  it("closes and refunds what nobody answered, with nobody reading anything, and nothing else", async () => {
    const stale = await booking();
    const request = await booking({ status: "confirmed", extra: asked });
    const future = await booking({ startedAgo: -HOUR });
    const confirmed = await booking({ status: "confirmed" });
    await new ExpiryReconciler(bookingService, log(), 1000).runOnce();
    expect(await row(stale.id)).toMatchObject({ status: "rejected", closureRefund: { state: "done" } });
    expect(await row(request.id)).toMatchObject({ status: "cancelled", cancellationRequest: { decision: "approved", auto: true } });
    expect([await balanceOf(stale.userId), await balanceOf(request.userId)]).toEqual([3000, 3000]);
    expect([(await row(future.id)).status, (await row(confirmed.id)).status]).toEqual(["pending", "confirmed"]);
  });

  it("several jobs and reads at once close each booking once", async () => {
    const stale = await Promise.all([booking(), booking(), booking()]);
    await Promise.all(Array.from({ length: 6 }, () => bookingService.expireStale()));
    for (const b of stale) expect(await balanceOf(b.userId)).toBe(3000);
  });

  it("a booking that cannot be closed is recorded, waits, and never stops the others", async () => {
    const bad = await booking({ startedAgo: 2 * HOUR });
    const good = await booking();
    const request = await booking({ status: "confirmed", extra: asked });
    const real = BookingRepository.prototype.transition;
    vi.spyOn(BookingRepository.prototype, "transition").mockImplementation(function (this: InstanceType<typeof BookingRepository>, id, ...rest) {
      return String(id) === bad.id ? Promise.reject(new Error("cannot be written")) : real.call(this, id, ...rest);
    });
    const logger = log();
    const job = new ExpiryReconciler(bookingService, logger, 1000);
    await job.runOnce();
    expect([(await row(good.id)).status, (await row(request.id)).status]).toEqual(["rejected", "cancelled"]);
    expect((await row(bad.id)).expiryFailure).toMatchObject({ attempts: 1, lastError: "Error: cannot be written" });
    expect(logger.warn).toHaveBeenCalledWith("Obligation failed, will retry", expect.objectContaining({ id: bad.id, obligation: "expiry", attempts: 1 }));
    await job.runOnce(); // still waiting its turn
    expect((await row(bad.id)).expiryFailure!.attempts).toBe(1);
    vi.restoreAllMocks();
    await Booking.updateOne({ _id: bad.id }, { $set: { "expiryFailure.nextAttemptAt": new Date(Date.now() - 1000) } });
    await job.runOnce();
    expect((await row(bad.id)).status).toBe("rejected");
    expect(await balanceOf(bad.userId)).toBe(3000);
  });

  it("is off when the interval is 0", () => {
    const expire = vi.fn();
    vi.useFakeTimers();
    try {
      const off = new ExpiryReconciler({ expireStale: expire }, log(), 0);
      const on = new ExpiryReconciler({ expireStale: expire }, log(), 1000);
      off.start();
      vi.advanceTimersByTime(5000);
      expect(expire).not.toHaveBeenCalled();
      on.start();
      vi.advanceTimersByTime(1000);
      expect(expire).toHaveBeenCalledTimes(1);
      on.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

const cancelled = (field: string, extra: Record<string, unknown> = {}) => ({
  status: "cancelled",
  extra: {
    holdsSlot: false,
    cancelledAt: new Date(Date.now() - 40 * MINUTE),
    [field]: { state: "pending", amountPaise: 3000, note: "Booking cancelled", attempts: 0, nextAttemptAt: new Date(Date.now() - 1000) },
    ...extra,
  },
});

describe("what an operator sees", () => {
  it("a failing refund is recorded, stays pending, and is logged as stuck from the fifth attempt", async () => {
    const owed = await booking(cancelled("closureRefund"));
    vi.spyOn(WalletRepository.prototype, "creditEnergyOnce").mockRejectedValue(
      Object.assign(new Error('Write to mongodb://admin:hunter2@db/x failed for "priya@example.com" { balancePaise: 123456 }'), { name: "MongoServerError", codeName: "DocumentValidationFailure" }),
    );
    const logger = log();
    const reconciler = new OrphanReconciler(bookingService, logger, 1000);
    for (let n = 1; n <= STUCK_ATTEMPTS; n++) {
      await Booking.updateOne({ _id: owed.id }, { $set: { "closureRefund.nextAttemptAt": new Date(Date.now() - 1000) } });
      await reconciler.runOnce();
    }
    const stored = (await row(owed.id)).closureRefund!;
    expect(stored).toMatchObject({ state: "pending", attempts: STUCK_ATTEMPTS });
    expect(stored.lastAttemptAt).toBeInstanceOf(Date);
    expect(stored.lastError).toBe("MongoServerError DocumentValidationFailure: Write to <url> failed for <value> <details>");
    expect(logger.error).toHaveBeenCalledWith("Obligation stuck", expect.objectContaining({ id: owed.id, obligation: "driver_refund", attempts: STUCK_ATTEMPTS }));
    expect(JSON.stringify([logger.warn.mock.calls, logger.error.mock.calls])).not.toMatch(/hunter2|priya|123456|amountPaise/);
  });

  it("a failing keyed-fee refund is recorded the same way", async () => {
    const owed = await booking(cancelled("refundObligation", { clientRequestId: "ops-key-000000000001" }));
    vi.spyOn(WalletRepository.prototype, "releaseForBooking").mockRejectedValue(new Error("cannot be written"));
    const failures: SweepFailure[] = [];
    await bookingService.reconcileOrphans(undefined, undefined, (f) => failures.push(f));
    expect((await row(owed.id)).refundObligation).toMatchObject({ state: "pending", attempts: 1, lastError: "Error: cannot be written" });
    expect(failures).toMatchObject([{ id: owed.id, obligation: "booking_fee_refund", attempts: 1 }]);
  });

  it("the payment reconciler logs each failure", async () => {
    const dead = await deadClaim(10 * MINUTE);
    unwritable([dead.userId]);
    const logger = log();
    await new EnergyPaymentReconciler(engine(), logger, 1000).runOnce();
    expect(logger.warn).toHaveBeenCalledWith("Obligation failed, will retry", expect.objectContaining({ id: dead.id.toString(), obligation: "payment_claim", attempts: 1 }));
  });

  it("the report lists every open obligation, oldest first, marks the stuck ones, shows no amounts, and changes nothing", async () => {
    const claim = await deadClaim(2 * MINUTE);
    const payout = await owedPayout();
    const refund = await booking(cancelled("closureRefund"));
    const fee = await booking(cancelled("refundObligation", { cancelledAt: new Date(Date.now() - MINUTE) }));
    const unanswered = await booking({ startedAgo: 3 * HOUR });
    await booking({ startedAgo: -HOUR });
    const snapshot = async () => JSON.stringify([await Booking.collection.find().toArray(), await WalkIn.collection.find().toArray()]);
    const before = await snapshot();
    const items = await listPendingObligations(new Date(), 15 * MINUTE);
    expect(items.map((i) => [i.obligation, i.id, i.stuck])).toEqual([
      ["expiry", unanswered.id, true],
      ["driver_refund", refund.id, true],
      ["owner_payout", payout.id.toString(), true],
      ["payment_claim", claim.id.toString(), false],
      ["booking_fee_refund", fee.id, false],
    ]);
    expect(JSON.stringify(items)).not.toMatch(/Paise|claimToken|userId/);
    expect(await snapshot()).toBe(before);
  });

  it("a reason carries no data", () => {
    expect(failureReason(Object.assign(new Error('E11000 duplicate key error dup key: { email: "a@b.com" }'), { name: "MongoServerError", code: 11000 }))).toBe(
      "MongoServerError 11000: E11000 duplicate key error dup key: <details>",
    );
    expect(failureReason(new Error("The record for 64b7f0c2a1b2c3d4e5f6a7b9 is for 7800 paise"))).toBe("Error: The record for <id> is for <n> paise");
    expect(failureReason(new Error("x".repeat(500))).length).toBeLessThanOrEqual(200);
  });
});
