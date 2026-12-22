/*
 * Refund evidence is crash-durable, and the fallback refund cannot credit twice. Based on the reconcile test setup. Durable orphan reconciliation: a live keyed booking whose wallet entry says the fee was given back is voided by the periodic
 * sweep even if nothing else ever touches it. An orphan is built the way it really arises: a saved booking whose entry is then
 * flipped to released by the wallet's own method (which credits the fee). Throwaway MongoDB only.
 */
import mongoose from "mongoose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_refund_obligation_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { BookingRepository } = await import("./repositories/booking.repository");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");
const { bookingService } = await import("../../test/dependencies");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const START = 50_000;
let codes = 2100;
let day = 3;
let hour = 8;
let stationId: string;
let ownerAgent: Agent;
const nextSlot = () => {
  if (++hour > 20) {
    hour = 9;
    day++;
  }
  return istHour(day, hour);
};

async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RO-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const balance = async (d: D) => (await d.agent.get("/wallet")).body.data.balancePaise as number;

let keyN = 0;
/** A normal, funded booking. */
async function book(d?: D) {
  const driverForBooking = d ?? (await driver());
  const key = `owed-key-${String(++keyN).padStart(4, "0")}-000000000`;
  const req = { socCurrent: 20, socTarget: 80, stationId, carId: driverForBooking.carId, startsAt: nextSlot(), chargerIndex: 0, clientRequestId: key };
  const res = await driverForBooking.agent.post("/bookings").send(req).expect(201);
  return { d: driverForBooking, key, req, id: res.body.data.booking.id as string };
}
const ownerReject = (id: string) => ownerAgent.patch(`/owner/bookings/${id}/reject`).send({ reason: "Charger is out of service" });

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  ownerAgent = await signIn(owner);
  stationId = (
    await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId: owner.id,
      name: "Reconcile Hub",
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    })
  ).id;
});
afterEach(() => vi.restoreAllMocks());

afterEach(() => vi.restoreAllMocks());

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  ownerAgent = await signIn(owner);
  stationId = (
    await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId: owner.id,
      name: "Reconcile Hub",
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    })
  ).id;
});
afterEach(() => vi.restoreAllMocks());

afterEach(() => vi.restoreAllMocks());

afterEach(() => vi.restoreAllMocks());

const pastSlot = (id: string) => Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 1800_000) });
const crash = (m = "process died") => new Error(m);
const rejectedNotices = (id: string) => Notification.countDocuments({ userId: id, title: /rejected|not confirmed|cancel/i });
const lines = (userId: string) => WalletTransaction.countDocuments({ userId, type: "refund" });
const row = (id: string) => Booking.findById(id).lean();
const restart = () => {
  (bookingService as unknown as { _sweepAfter: unknown })._sweepAfter = null;
};
const sweep = () => bookingService.reconcileOrphans(500);

/**
 * Tests share this file's database, and some deliberately leave a failing refund pending (with a retry time a few seconds
 * or a minute ahead). A claim or a sweep takes whichever refund is due first, so a leftover that came due while the suite
 * ran would be taken instead of the test's own: whether it did depended only on how fast the suite ran. Before each test,
 * every refund still pending from earlier tests is moved out of reach (retry time far ahead; still pending, otherwise
 * untouched), so each test sees only the refunds it creates. `except` keeps the given bookings as they are.
 */
const PARKED = new Date("2999-01-01T00:00:00.000Z");
async function parkPendingRefunds(except: string[] = []): Promise<void> {
  await Booking.updateMany({ "refundObligation.state": "pending", _id: { $nin: except.map((id) => new mongoose.Types.ObjectId(id)) } }, { $set: { "refundObligation.nextAttemptAt": PARKED } });
}
beforeEach(() => parkPendingRefunds());
/** Rejects through the real endpoint, with the wallet's refund failing before it does anything. */
async function rejectWithCrash(b: Awaited<ReturnType<typeof book>>) {
  vi.spyOn(WalletRepository.prototype, "releaseForBooking").mockRejectedValueOnce(crash("died before the credit"));
  const r = await ownerReject(b.id);
  vi.restoreAllMocks();
  return r;
}

describe("a closure's refund is a durable obligation", () => {
  it("crash after the closure, before the credit: the closure and the obligation are both recorded, the driver is told once, and nothing is credited yet", async () => {
    const b = await book();
    const r = await rejectWithCrash(b);
    expect(r.status).toBe(200);
    expect(await row(b.id)).toMatchObject({ status: "rejected", holdsSlot: false, refundObligation: { state: "pending", amountPaise: FEE } });
    expect(await balance(b.d)).toBe(START - FEE);
    expect(await lines(b.d.id)).toBe(0);
    expect(await rejectedNotices(b.d.id)).toBe(1);
  });

  it("restart and automatic recovery: the sweep applies the pending refund once and marks it done, with no second notification", async () => {
    const b = await book();
    await rejectWithCrash(b);
    restart();
    const first = await sweep();
    expect(first.refunded).toBeGreaterThanOrEqual(1);
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
    expect((await row(b.id))!.refundTransactionId).toBeTruthy();
    expect(await rejectedNotices(b.d.id)).toBe(1);
  });

  it("crash after the credit, before the obligation is marked done: the retry credits nothing more and then marks it done", async () => {
    const b = await book();
    vi.spyOn(BookingRepository.prototype, "completeRefund").mockRejectedValueOnce(crash("died before marking it done"));
    expect((await ownerReject(b.id)).status).toBe(200);
    vi.restoreAllMocks();
    expect(await balance(b.d)).toBe(START); // already credited
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "pending" } });
    restart();
    await sweep();
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
  });

  it("crash after the credit but before its history line: recovery completes, one credit, and the line is written", async () => {
    const b = await book();
    vi.spyOn(WalletRepository.prototype, "recordOnce").mockRejectedValueOnce(crash("died before the line"));
    expect((await ownerReject(b.id)).status).toBe(200);
    vi.restoreAllMocks();
    expect(await balance(b.d)).toBe(START);
    await sweep();
    expect(await balance(b.d)).toBe(START);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
  });

  it("repeated reconciliation after completion changes nothing", async () => {
    const b = await book();
    await rejectWithCrash(b);
    await sweep();
    const snapshot = { balance: await balance(b.d), lines: await lines(b.d.id), notices: await rejectedNotices(b.d.id) };
    for (let i = 0; i < 4; i++) {
      restart();
      const r = await sweep();
      expect(r.refunded ?? 0).toBe(0);
    }
    expect({ balance: await balance(b.d), lines: await lines(b.d.id), notices: await rejectedNotices(b.d.id) }).toEqual(snapshot);
  });

  it("concurrent reconciliation workers: one credit, one history line, the obligation done once", async () => {
    const bookings = [await book(), await book(), await book()];
    for (const b of bookings) await rejectWithCrash(b);
    await Promise.all(Array.from({ length: 6 }, () => sweep()));
    for (const b of bookings) {
      expect(await balance(b.d)).toBe(START);
      expect(await lines(b.d.id)).toBe(1);
      expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
    }
  });

  it("a failing refund stays pending, is retried after its delay, and is done only when the refund really happens", async () => {
    const b = await book();
    await rejectWithCrash(b);
    const NOW = { baseMs: 0, maxMs: 0, leaseMs: 0 }; // retry at once, so every sweep tries it
    vi.spyOn(WalletRepository.prototype, "releaseForBooking").mockRejectedValue(crash("wallet down"));
    const r1 = await bookingService.reconcileOrphans(500, NOW);
    const r2 = await bookingService.reconcileOrphans(500, NOW);
    vi.restoreAllMocks();
    expect(r1.failed + r2.failed).toBeGreaterThanOrEqual(2);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "pending", attempts: 2 } });
    expect(await balance(b.d)).toBe(START - FEE);
    await bookingService.reconcileOrphans(500, NOW);
    expect(await balance(b.d)).toBe(START);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
  });
});

describe("only closures that owe a refund create an obligation", () => {
  it("a closure that returns nothing (late cancellation rejected: the station keeps the fee) creates none", async () => {
    const b = await book();
    const closed = await bookingService.close((await row(b.id))!, { status: "cancelled", note: "late", from: ["pending"], refundPaise: 0, keepPaise: FEE, refundNote: "none" });
    expect(closed).not.toBeNull();
    expect((await row(b.id))!.refundObligation).toBeUndefined();
    await sweep();
    expect(await balance(b.d)).toBe(START - FEE);
    expect(await lines(b.d.id)).toBe(0);
  });

  it("a partial refund on a keyed booking is refused before anything is written", async () => {
    const b = await book();
    await expect(bookingService.close((await row(b.id))!, { status: "cancelled", note: "partial", from: ["pending"], refundPaise: 500, refundNote: "partial" })).rejects.toThrow(
      "Unsupported partial refund",
    );
    expect(await row(b.id)).toMatchObject({ status: "pending", holdsSlot: true });
    expect((await row(b.id))!.refundObligation).toBeUndefined();
    expect(await balance(b.d)).toBe(START - FEE);
  });

  it("an unkeyed booking is closed exactly as before, with no obligation", async () => {
    const d = await driver();
    const req = { socCurrent: 20, socTarget: 80, stationId, carId: d.carId, startsAt: nextSlot(), chargerIndex: 0 };
    const id = (await d.agent.post("/bookings").send(req).expect(201)).body.data.booking.id as string;
    expect((await ownerReject(id)).status).toBe(200);
    expect((await row(id))!.refundObligation).toBeUndefined();
    expect(await balance(d)).toBe(START);
    expect(await lines(d.id)).toBe(1);
  });

  it("an orphan being voided creates none and credits nothing", async () => {
    const b = await book();
    await new WalletRepository().releaseForBooking(b.d.id, FEE, b.key, 0);
    expect((await ownerReject(b.id)).status).toBe(409);
    expect((await row(b.id))!.refundObligation).toBeUndefined();
    expect(await balance(b.d)).toBe(START);
  });
});

describe("existing closures still behave the same, with the refund recorded and completed", () => {
  const settled = async (b: Awaited<ReturnType<typeof book>>) => {
    expect(await row(b.id)).toMatchObject({ holdsSlot: false, paymentStatus: "refunded", refundedPaise: FEE, refundObligation: { state: "done", amountPaise: FEE } });
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
    restart();
    await sweep();
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
  };

  it("owner rejection: refunded once, the driver told once", async () => {
    const b = await book();
    expect((await ownerReject(b.id)).status).toBe(200);
    expect(await row(b.id)).toMatchObject({ status: "rejected" });
    await settled(b);
    expect(await Notification.countDocuments({ userId: b.d.id, title: /rejected/i })).toBe(1);
  });

  it("driver cancellation: refunded once, the owner told once", async () => {
    const b = await book();
    const owner = await Notification.countDocuments({ title: /cancel/i });
    expect((await b.d.agent.patch(`/bookings/${b.id}/cancel`).send({})).status).toBe(200);
    expect(await row(b.id)).toMatchObject({ status: "cancelled" });
    await settled(b);
    expect(await Notification.countDocuments({ title: /cancel/i })).toBe(owner + 1);
  });

  it("expiry: refunded once, the driver told once, however often it runs", async () => {
    const b = await book();
    await pastSlot(b.id);
    await bookingService.expireStale();
    await bookingService.expireStale();
    expect(await row(b.id)).toMatchObject({ status: "rejected" });
    await settled(b);
    expect(await Notification.countDocuments({ userId: b.d.id, title: /not confirmed/i })).toBe(1);
  });

  it("rejection, cancellation and expiry together: one closure, one credit, one history line", async () => {
    const b = await book();
    await pastSlot(b.id);
    await Promise.all([ownerReject(b.id), b.d.agent.patch(`/bookings/${b.id}/cancel`).send({}), bookingService.expireStale(), ownerReject(b.id)]);
    restart();
    await sweep();
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
    expect((await row(b.id))!.refundObligation).toMatchObject({ state: "done" });
  });
});

describe("partial refunds are not a business outcome for keyed bookings", () => {
  it("every closure of a keyed booking returns the whole fee or nothing: the energy paid up front is always zero", async () => {
    const b = await book();
    const fresh = (await row(b.id))!;
    expect(fresh).toMatchObject({ bookingFeePaise: FEE, amountPaise: FEE, energyPaise: 0 });
    // The one closure that returns something other than the fee returns the prepaid energy: zero here, so it returns nothing and the station keeps the fee.
    await Booking.updateOne({ _id: b.id }, { status: "confirmed", "cancellationRequest.requestedAt": new Date(), "cancellationRequest.reason": "need to leave" });
    const closed = await bookingService.decideCancellation((await row(b.id))!, "rejected", "no");
    expect(closed).toMatchObject({ status: "cancelled", refundedPaise: 0, ownerEarnedPaise: FEE });
    expect(closed!.refundObligation).toBeUndefined();
    expect(await balance(b.d)).toBe(START - FEE);
    expect(await lines(b.d.id)).toBe(0);
  });

  it("an approved late cancellation returns the whole fee through the obligation", async () => {
    const b = await book();
    await Booking.updateOne({ _id: b.id }, { status: "confirmed", "cancellationRequest.requestedAt": new Date(), "cancellationRequest.reason": "need to leave" });
    const closed = await bookingService.decideCancellation((await row(b.id))!, "approved", "ok");
    expect(closed).toMatchObject({ status: "cancelled", refundedPaise: FEE });
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done", amountPaise: FEE } });
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
  });

  it("if a keyed booking ever carried prepaid energy, closing it is refused rather than half-refunded", async () => {
    const b = await book();
    await Booking.updateOne({ _id: b.id }, { status: "confirmed", energyPaise: 700, amountPaise: FEE + 700, "cancellationRequest.requestedAt": new Date(), "cancellationRequest.reason": "x" });
    await expect(bookingService.decideCancellation((await row(b.id))!, "rejected")).rejects.toThrow("Unsupported partial refund");
    expect(await row(b.id)).toMatchObject({ status: "confirmed" });
    expect(await balance(b.d)).toBe(START - FEE);
  });
});

describe("pending refunds are retried fairly", () => {
  const DEFAULT_RETRY = { baseMs: 60_000, maxMs: 3_600_000, leaseMs: 60_000 };
  /** n bookings closed with their refund crashed, oldest first. */
  async function pending(n: number) {
    const out: Awaited<ReturnType<typeof book>>[] = [];
    for (let i = 0; i < n; i++) {
      const b = await book();
      await rejectWithCrash(b);
      out.push(b);
    }
    return out;
  }
  /** Makes the refund of one booking fail for good, and everyone else's work normally. */
  function failFor(key: string) {
    const real = WalletRepository.prototype.releaseForBooking;
    return vi.spyOn(WalletRepository.prototype, "releaseForBooking").mockImplementation(async function (
      this: InstanceType<typeof WalletRepository>,
      userId: string,
      amount: number,
      k: string,
      cycle: number,
    ) {
      if (k === key) throw crash("this one never works");
      return await real.call(this, userId, amount, k, cycle);
    });
  }
  const done = async (b: Awaited<ReturnType<typeof book>>) => (await row(b.id))!.refundObligation?.state === "done";

  it("a permanently failing early refund does not hold up the later ones: several batches, repeated passes, a restart", async () => {
    const all = await pending(8);
    const stuck = all[0]!;
    failFor(stuck.key);
    const first = await bookingService.reconcileOrphans(3, DEFAULT_RETRY);
    expect(first.failed).toBe(1); // the stuck one was tried first and deferred...
    expect(first.refunded).toBe(2); // ...and the sweep went on to the next two
    restart(); // a restart changes nothing: the progress is in the database
    const second = await bookingService.reconcileOrphans(3, DEFAULT_RETRY);
    expect(second.refunded).toBe(3);
    const third = await bookingService.reconcileOrphans(3, DEFAULT_RETRY);
    expect(third.refunded).toBe(2);
    expect((await Promise.all(all.slice(1).map(done))).every(Boolean)).toBe(true);
    for (const b of all.slice(1)) expect(await balance(b.d)).toBe(START);
    // The stuck one: still pending, tried once, nothing credited, and not tried again until its delay is over.
    expect(await row(stuck.id)).toMatchObject({ refundObligation: { state: "pending", attempts: 1 } });
    expect((await row(stuck.id))!.refundObligation!.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await balance(stuck.d)).toBe(START - FEE);
    const idle = await bookingService.reconcileOrphans(3, DEFAULT_RETRY);
    expect(idle.refunded).toBe(0);
    expect(idle.failed).toBe(0);
    expect(await row(stuck.id)).toMatchObject({ refundObligation: { attempts: 1 } });
  });

  it("when the stuck refund's delay is over and the wallet works again, it is completed, once", async () => {
    const all = await pending(3);
    const stuck = all[0]!;
    failFor(stuck.key);
    await bookingService.reconcileOrphans(10, DEFAULT_RETRY);
    vi.restoreAllMocks();
    expect(await done(stuck)).toBe(false);
    await Booking.updateOne({ _id: stuck.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1000) });
    const r = await bookingService.reconcileOrphans(10, DEFAULT_RETRY);
    expect(r.refunded).toBe(1);
    expect(await done(stuck)).toBe(true);
    expect(await balance(stuck.d)).toBe(START);
    expect(await lines(stuck.d.id)).toBe(1);
  });

  it("the delay grows with each failure and is capped", async () => {
    const [stuck] = await pending(1);
    failFor(stuck!.key);
    const retry = { baseMs: 1000, maxMs: 3000, leaseMs: 1000 };
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      await Booking.updateOne({ _id: stuck!.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1) });
      const before = Date.now();
      await bookingService.reconcileOrphans(10, retry);
      delays.push((await row(stuck!.id))!.refundObligation!.nextAttemptAt!.getTime() - before);
    }
    expect(delays[1]!).toBeGreaterThan(delays[0]!);
    expect(Math.max(...delays)).toBeLessThanOrEqual(3000 + 500);
    expect(await row(stuck!.id)).toMatchObject({ refundObligation: { state: "pending", attempts: 5 } });
  });

  it("concurrent sweep workers over several batches credit each refund exactly once", async () => {
    const all = await pending(9);
    await Promise.all(Array.from({ length: 4 }, () => bookingService.reconcileOrphans(3, DEFAULT_RETRY)));
    await Promise.all(Array.from({ length: 4 }, () => bookingService.reconcileOrphans(3, DEFAULT_RETRY)));
    for (const b of all) {
      expect(await done(b)).toBe(true);
      expect(await balance(b.d)).toBe(START);
      expect(await lines(b.d.id)).toBe(1);
    }
  });

  it("a worker that dies after claiming a refund only delays it by the lease, then another finishes it", async () => {
    const [b] = await pending(1);
    const claimed = await new BookingRepository().claimPendingRefund(new Date(), 60_000); // taken, then the worker dies
    expect(claimed).not.toBeNull();
    const during = await bookingService.reconcileOrphans(10, DEFAULT_RETRY);
    expect(during.refunded).toBe(0); // not due while leased
    await Booking.updateOne({ _id: b!.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1000) });
    const after = await bookingService.reconcileOrphans(10, DEFAULT_RETRY);
    expect(after.refunded).toBe(1);
    expect(await balance(b!.d)).toBe(START);
  });

  it("a refund that failed is never skipped over silently: it stays pending until it really succeeds", async () => {
    const all = await pending(4);
    failFor(all[1]!.key);
    for (let i = 0; i < 3; i++) await bookingService.reconcileOrphans(2, DEFAULT_RETRY);
    expect(await row(all[1]!.id)).toMatchObject({ refundObligation: { state: "pending" } });
    expect(await balance(all[1]!.d)).toBe(START - FEE);
    for (const b of [all[0]!, all[2]!, all[3]!]) expect(await done(b)).toBe(true);
  });
});

describe("refunds recorded before retry times existed, and stale workers", () => {
  const cfg = { baseMs: 60_000, maxMs: 3_600_000, leaseMs: 60_000 };
  const claimRepo = new BookingRepository();
  /** Rewrites the obligation to the shape the first version wrote: state, amount and note only. */
  const oldShape = (id: string) => Booking.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { refundObligation: { state: "pending", amountPaise: FEE, note: "refund" } } });
  async function owedRefund() {
    const b = await book();
    await rejectWithCrash(b);
    return b;
  }

  it("a pending refund in the old shape (no attempts, no retry time) is due at once and the sweep completes it", async () => {
    const b = await owedRefund();
    await oldShape(b.id);
    const raw = await Booking.collection.findOne({ _id: new mongoose.Types.ObjectId(b.id) });
    expect(raw!.refundObligation).toEqual({ state: "pending", amountPaise: FEE, note: "refund" });
    const r = await bookingService.reconcileOrphans(10, cfg);
    expect(r.refunded).toBeGreaterThanOrEqual(1);
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
  });

  it("a retry time of null counts as due too, and old-shape records sort ahead of dated ones", async () => {
    const [older, dated] = [await owedRefund(), await owedRefund()];
    await Booking.collection.updateOne({ _id: new mongoose.Types.ObjectId(older.id) }, { $set: { "refundObligation.nextAttemptAt": null } });
    const first = await claimRepo.claimPendingRefund(new Date(), 60_000);
    expect(String(first!._id)).toBe(older.id);
    await bookingService.reconcileOrphans(10, cfg);
    expect(await balance(dated.d)).toBe(START);
  });

  it("completed obligations are never selected, whatever shape they have", async () => {
    const b = await owedRefund();
    await bookingService.reconcileOrphans(10, cfg);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
    // A done one with an old retry time, one with none at all, and a closure that never owed anything.
    await Booking.updateOne({ _id: b.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 86_400_000) });
    const noRefund = await book();
    await bookingService.close((await row(noRefund.id))!, { status: "cancelled", note: "late", from: ["pending"], refundPaise: 0, keepPaise: FEE, refundNote: "none" });
    const attempts = (await row(b.id))!.refundObligation!.attempts;
    const claimed = await claimRepo.claimPendingRefund(new Date(), 60_000);
    expect(claimed).toBeNull();
    expect((await row(b.id))!.refundObligation).toMatchObject({ state: "done", attempts });
    expect((await row(noRefund.id))!.refundObligation).toBeUndefined();
  });

  it("stale worker: A claims, its lease ends, B claims and completes, A resumes on both its success and failure paths: nothing changes", async () => {
    const b = await owedRefund();
    const aDoc = await claimRepo.claimPendingRefund(new Date(), 60_000); // A
    expect(String(aDoc!._id)).toBe(b.id);
    await Booking.updateOne({ _id: b.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1000) }); // A's lease ends
    const bDoc = await claimRepo.claimPendingRefund(new Date(), 60_000); // B
    expect(bDoc!.refundObligation!.claimToken).not.toBe(aDoc!.refundObligation!.claimToken);
    expect(await bookingService.settleRefund(bDoc!)).toBe(true); // B refunds and marks it done
    const after = await row(b.id);
    expect(after).toMatchObject({ refundObligation: { state: "done" } });
    expect(await balance(b.d)).toBe(START);

    // A resumes. Success path: the refund is a no-op, and marking done must not touch anything.
    expect(await bookingService.settleRefund(aDoc!)).toBe(true);
    // A resumes. Failure path: deferring must not reopen or move anything.
    await claimRepo.deferRefund(b.id, aDoc!.refundObligation!.claimToken, new Date(), 3_600_000);
    expect(await claimRepo.completeRefund(b.id, aDoc!.refundObligation!.claimToken)).toBe(false);
    const final = await row(b.id);
    expect(final!.refundObligation).toEqual(after!.refundObligation);
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
  });

  it("isolation: a refund another test left pending that has come due is claimed ahead of this test's own; parked, it is not", async () => {
    // What earlier tests leave behind: a refund still pending, whose retry time has passed by the time this test runs.
    const leftover = await owedRefund();
    await Booking.updateOne({ _id: leftover.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 60_000) });
    const b = await owedRefund();
    // The hazard, deterministically: the global claim takes the leftover, not this test's refund.
    const unparked = await claimRepo.claimPendingRefund(new Date(), 60_000);
    expect(String(unparked!._id)).toBe(leftover.id);
    await Booking.updateOne({ _id: leftover.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 60_000) });
    // What runs before each test: earlier refunds parked (still pending, untouched otherwise). Now this test's own is claimed.
    await parkPendingRefunds([b.id]);
    expect((await row(leftover.id))!.refundObligation).toMatchObject({ state: "pending", nextAttemptAt: PARKED });
    const claimed = await claimRepo.claimPendingRefund(new Date(), 60_000);
    expect(String(claimed!._id)).toBe(b.id);
    expect(await claimRepo.claimPendingRefund(new Date(), 60_000)).toBeNull();
  });

  it("stale worker: A's failure path cannot push back the retry time that B holds", async () => {
    const b = await owedRefund();
    const aDoc = await claimRepo.claimPendingRefund(new Date(), 60_000);
    await Booking.updateOne({ _id: b.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1000) });
    const bDoc = await claimRepo.claimPendingRefund(new Date(), 60_000);
    const held = (await row(b.id))!.refundObligation!;
    await claimRepo.deferRefund(b.id, aDoc!.refundObligation!.claimToken, new Date(), 3_600_000); // A's late failure
    const stillHeld = (await row(b.id))!.refundObligation!;
    expect(stillHeld.nextAttemptAt!.getTime()).toBe(held.nextAttemptAt!.getTime());
    expect(stillHeld.attempts).toBe(held.attempts);
    expect(stillHeld.claimToken).toBe(bDoc!.refundObligation!.claimToken);
    // B's own failure path still works.
    await claimRepo.deferRefund(b.id, bDoc!.refundObligation!.claimToken, new Date(), 3_600_000);
    expect((await row(b.id))!.refundObligation).toMatchObject({ state: "pending", attempts: held.attempts! + 1 });
  });

  it("stale worker running the real sweep path: A's slow refund finishing after B's changes nothing and credits nothing more", async () => {
    const b = await owedRefund();
    const gate = (() => {
      let open!: () => void;
      const p = new Promise<void>((r) => (open = r));
      return { p, open };
    })();
    const real = WalletRepository.prototype.releaseForBooking;
    let first = true;
    vi.spyOn(WalletRepository.prototype, "releaseForBooking").mockImplementation(async function (this: InstanceType<typeof WalletRepository>, u: string, a: number, k: string, c: number) {
      if (first && k === b.key) {
        first = false;
        await gate.p; // A stalls inside its wallet call for this refund (other tests' refunds may share the database)
      }
      return await real.call(this, u, a, k, c);
    });
    const a = bookingService.reconcileOrphans(10, { ...cfg, leaseMs: 60_000 }); // A claims, then stalls
    // A's first claim is this refund (earlier tests' refunds are parked before each test); the bound only allows for a slow database.
    await vi.waitFor(async () => expect((await row(b.id))!.refundObligation!.claimToken).toBeTruthy(), { timeout: 10_000 });
    await Booking.updateOne({ _id: b.id }, { "refundObligation.nextAttemptAt": new Date(Date.now() - 1000) }); // A's lease ends
    const bResult = await bookingService.reconcileOrphans(10, cfg); // B does it all
    expect(bResult.refunded).toBeGreaterThanOrEqual(1);
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } }); // B finished this one before A resumes
    gate.open();
    await a; // A resumes
    expect(await row(b.id)).toMatchObject({ refundObligation: { state: "done" } });
    expect(await balance(b.d)).toBe(START);
    expect(await lines(b.d.id)).toBe(1);
  });
});
