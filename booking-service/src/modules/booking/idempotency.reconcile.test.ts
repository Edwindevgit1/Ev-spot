/*
 * Durable orphan reconciliation: a live keyed booking whose wallet entry says the fee was given back is voided by the periodic
 * sweep even if nothing else ever touches it. An orphan is built the way it really arises: a saved booking whose entry is then
 * flipped to released by the wallet's own method (which credits the fee). Throwaway MongoDB only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn, createAccount } = await setupIntegration("evspot_idempotency_reconcile_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");
const { bookingService } = await import("../../test/dependencies");
const { OrphanReconciler } = await import("./jobs/orphanReconciler");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const START = 50_000;
let codes = 1700;
let day = 3;
let hour = 8;
let stationId: string;
const nextSlot = () => {
  if (++hour > 20) {
    hour = 9;
    day++;
  }
  return istHour(day, hour);
};

async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RC-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const balance = async (d: D) => (await d.agent.get("/wallet")).body.data.balancePaise as number;
const holdOf = async (id: string, key: string) => ((await Wallet.findOne({ userId: id }).select("+requestHolds").lean())?.requestHolds ?? []).find((h) => h.key === key);
const live = (id: string) => Booking.find({ userId: id, holdsSlot: true }).lean();
const refundLines = (id: string) => WalletTransaction.countDocuments({ userId: id, type: "refund" });
const notices = (id: string) => Notification.countDocuments({ userId: id });

let keyN = 0;
/** A normal, funded booking. */
async function book(d?: D) {
  const driverForBooking = d ?? (await driver());
  const key = `reconcile-key-${String(++keyN).padStart(4, "0")}-000000000`;
  const req = { socCurrent: 20, socTarget: 80, stationId, carId: driverForBooking.carId, startsAt: nextSlot(), chargerIndex: 0, clientRequestId: key };
  const res = await driverForBooking.agent.post("/bookings").send(req).expect(201);
  return { d: driverForBooking, key, req, id: res.body.data.booking.id as string };
}
/** An orphan: live booking, entry released, fee credited once by the wallet's own method. */
async function orphan() {
  const b = await book();
  const repo = new WalletRepository();
  const wallet = await repo.releaseForBooking(b.d.id, FEE, b.key, 0);
  expect(wallet).not.toBeNull();
  await repo.recordOnce({
    userId: b.d.id,
    type: "refund",
    direction: "credit",
    amountPaise: FEE,
    balanceAfterPaise: wallet!.balancePaise,
    note: "refund",
    bookingId: b.id as never,
    requestKey: `${b.key}#0`,
  });
  // The refusing worker marked the request failed, as it does when it gives the fee back.
  await BookingRequest.updateOne({ userId: b.d.id, clientRequestId: b.key }, { state: "failed" });
  expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "released" });
  expect(await live(b.d.id)).toHaveLength(1);
  return b;
}
/** Voided: slot freed, refunded flag, key cleared, and the driver was credited exactly once. */
async function expectVoided(b: Awaited<ReturnType<typeof book>>) {
  expect(await Booking.findById(b.id).lean()).toMatchObject({ status: "cancelled", holdsSlot: false, paymentStatus: "refunded" });
  expect((await Booking.findById(b.id).lean())!.clientRequestId).toBeUndefined();
  expect(await balance(b.d)).toBe(START);
  expect(await refundLines(b.d.id)).toBe(1);
}
/** Runs sweep passes until a full lap of the live bookings has been made. */
async function sweepAll() {
  let voided = 0;
  let failed = 0;
  for (let i = 0; i < 50; i++) {
    const r = await bookingService.reconcileOrphans(3);
    voided += r.voided;
    failed += r.failed;
    if (r.scanned < 3) break;
  }
  return { voided, failed };
}

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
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

describe("orphan reconciliation sweep", () => {
  it("finds and voids an orphan nobody touched, with no second refund and no notification", async () => {
    const o = await orphan();
    const before = await notices(o.d.id);
    const r = await sweepAll();
    expect(r.voided).toBeGreaterThanOrEqual(1);
    await expectVoided(o);
    expect(await holdOf(o.d.id, o.key)).toMatchObject({ state: "released" }); // the wallet entry is left as it is
    expect(await notices(o.d.id)).toBe(before);
  });

  it("leaves a normal settled booking untouched, pending or confirmed", async () => {
    const pending = await book();
    const confirmed = await book();
    await Booking.updateOne({ _id: confirmed.id }, { status: "confirmed" });
    await sweepAll();
    for (const b of [pending, confirmed]) {
      expect(await Booking.findById(b.id).lean()).toMatchObject({ holdsSlot: true, clientRequestId: b.key });
      expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "settled" });
      expect(await balance(b.d)).toBe(START - FEE);
      expect(await refundLines(b.d.id)).toBe(0);
    }
    expect((await Booking.findById(confirmed.id).lean())!.status).toBe("confirmed");
  });

  it("an in-flight booking whose fee is still held is not touched", async () => {
    const b = await book();
    await Wallet.updateOne({ userId: b.d.id, "requestHolds.key": b.key }, { $set: { "requestHolds.$.state": "held" } });
    await sweepAll();
    expect(await live(b.d.id)).toHaveLength(1);
  });

  it("running again changes nothing: no second void, no second credit", async () => {
    const o = await orphan();
    await sweepAll();
    await expectVoided(o);
    const again = await sweepAll();
    expect(again.voided).toBe(0);
    await expectVoided(o);
  });

  it("two workers on the same batch void each orphan once and credit nothing", async () => {
    const orphans = [await orphan(), await orphan(), await orphan()];
    const normalOne = await book();
    const results = await Promise.all([bookingService.reconcileOrphans(100), bookingService.reconcileOrphans(100), bookingService.reconcileOrphans(100)]);
    expect(results.reduce((n, r) => n + r.voided, 0)).toBe(3); // each voided by exactly one worker
    for (const o of orphans) await expectVoided(o);
    expect(await live(normalOne.d.id)).toHaveLength(1);
  });

  it("a failure part-way through a batch is recovered by the next run", async () => {
    const orphans = [await orphan(), await orphan(), await orphan()];
    const real = BookingRepository.prototype.voidUnfunded;
    let calls = 0;
    vi.spyOn(BookingRepository.prototype, "voidUnfunded").mockImplementation(async function (this: unknown, ...args: Parameters<typeof real>) {
      if (++calls === 2) throw new Error("db hiccup");
      return await real.apply(this as never, args);
    });
    const first = await bookingService.reconcileOrphans(100);
    expect(first.failed).toBe(1);
    expect(first.voided).toBe(2);
    expect((await Promise.all(orphans.map((o) => live(o.d.id)))).filter((l) => l.length).length).toBe(1); // one left
    vi.restoreAllMocks();
    const second = await bookingService.reconcileOrphans(100);
    expect(second.voided).toBe(1);
    for (const o of orphans) await expectVoided(o);
  });

  it("a restart loses nothing: the work is found again from the database, and a small batch gets through them all", async () => {
    const orphans = [await orphan(), await orphan(), await orphan(), await orphan(), await orphan()];
    const one = await bookingService.reconcileOrphans(2); // part of the work, then the process "dies"
    expect(one.voided).toBeLessThanOrEqual(2);
    (bookingService as unknown as { _sweepAfter: unknown })._sweepAfter = null; // the new process knows nothing
    await sweepAll();
    for (const o of orphans) await expectVoided(o);
  });

  it("a new booking made with a reused key after cleanup is not voided", async () => {
    const o = await orphan();
    await sweepAll();
    await expectVoided(o);
    const retry = await o.d.agent.post("/bookings").send(o.req);
    expect(retry.status).toBe(201);
    const fresh = retry.body.data.booking.id as string;
    expect(fresh).not.toBe(o.id);
    await sweepAll();
    await sweepAll();
    expect(await Booking.findById(fresh).lean()).toMatchObject({ status: "pending", holdsSlot: true, clientRequestId: o.key });
    expect(await holdOf(o.d.id, o.key)).toMatchObject({ state: "settled" });
    expect(await balance(o.d)).toBe(START - FEE);
    expect(await refundLines(o.d.id)).toBe(1);
    expect((await o.d.agent.post("/bookings").send(o.req)).status).toBe(200); // and it replays
  });

  it("a stale view cannot void a booking that has since been funded again", async () => {
    // The sweep judges by the entry at the moment it looks. A booking whose entry is settled is never voided, whatever it was before.
    const o = await orphan();
    await Wallet.updateOne({ userId: o.d.id, "requestHolds.key": o.key }, { $set: { "requestHolds.$.state": "settled" } });
    await sweepAll();
    expect(await live(o.d.id)).toHaveLength(1);
  });
});

describe("the timer", () => {
  it("runs the sweep on its own interval, skips a pass that overlaps one still running, and stops", async () => {
    const o = await orphan();
    const warn = vi.fn();
    const reconciler = new OrphanReconciler(bookingService, { info: vi.fn(), warn, error: vi.fn() }, 25);
    reconciler.start();
    await vi.waitFor(async () => expect((await Booking.findById(o.id).lean())!.holdsSlot).toBe(false), { timeout: 5000 });
    reconciler.stop();
    await expectVoided(o);
    expect(warn).toHaveBeenCalled(); // the pass that voided something said so

    let release!: () => void;
    const slow = { reconcileOrphans: () => new Promise<{ scanned: number; voided: number; failed: number }>((r) => (release = () => r({ scanned: 0, voided: 0, failed: 0 }))) };
    const overlapping = new OrphanReconciler(slow, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, 1000);
    const firstPass = overlapping.runOnce();
    expect(await overlapping.runOnce()).toBe(false);
    release();
    expect(await firstPass).toBe(true);
  });

  it("a failing pass is logged and the timer keeps going", async () => {
    const error = vi.fn();
    const broken = new OrphanReconciler({ reconcileOrphans: () => Promise.reject(new Error("down")) }, { info: vi.fn(), warn: vi.fn(), error }, 1000);
    expect(await broken.runOnce()).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    expect(await broken.runOnce()).toBe(true);
  });

  it("an interval of 0 turns it off", () => {
    const r = new OrphanReconciler(bookingService, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, 0);
    r.start();
    r.stop();
  });
});

/** Pushes enough newer entries that the wallet's last-200 limit drops the older ones, as 200 later bookings would. */
const trimEntries = (userId: string) =>
  Wallet.updateOne(
    { userId },
    { $push: { requestHolds: { $each: Array.from({ length: 210 }, (_, i) => ({ key: `later-key-${i}-000000000000`, gen: 1, state: "settled", cycle: 0 })), $slice: -200 } } },
  );
const pastSlot = (id: string) => Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 1800_000) });
const sweepOnce = () => bookingService.reconcileOrphans(500);

describe("hold evidence survives the wallet's 200-entry limit", () => {
  it("an orphan is still detected and voided after its entry was trimmed (the refund line in the history proves it)", async () => {
    const o = await orphan();
    await trimEntries(o.d.id);
    expect(await holdOf(o.d.id, o.key)).toBeUndefined();
    await sweepOnce();
    await expectVoided(o);
    await sweepOnce();
    await expectVoided(o); // repeated: still one credit
  });

  it("a funded booking stays protected after the same amount of wallet activity, and is still refunded once on rejection", async () => {
    const b = await book();
    await trimEntries(b.d.id);
    expect(await holdOf(b.d.id, b.key)).toBeUndefined();
    await sweepOnce();
    await sweepOnce();
    expect(await live(b.d.id)).toHaveLength(1); // a missing entry is not proof of a refund
    expect(await balance(b.d)).toBe(START - FEE);
    // The owner rejects it: the entry is gone, so the fee goes back the plain way, once.
    const owner = await Booking.findById(b.id).lean();
    const closed = await bookingService.close(owner!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" });
    expect(closed).not.toBeNull();
    expect(await balance(b.d)).toBe(START);
    expect(await bookingService.close(owner!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" })).toBeNull();
    expect(await balance(b.d)).toBe(START);
  });

  it("closing a trimmed orphan (owner rejection, expiry) refunds nothing more", async () => {
    const o = await orphan();
    await trimEntries(o.d.id);
    const row = await Booking.findById(o.id).lean();
    expect(await bookingService.close(row!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" })).toBeNull();
    await expectVoided(o);
  });

  it("an unavailable hold record never voids a funded booking", async () => {
    const b = await book();
    vi.spyOn(WalletRepository.prototype, "holdEntry").mockRejectedValue(new Error("wallet read failed"));
    const r = await sweepOnce();
    expect(r.failed).toBeGreaterThanOrEqual(1);
    vi.restoreAllMocks();
    expect(await live(b.d.id)).toHaveLength(1);
    expect(await Booking.findById(b.id).lean()).toMatchObject({ clientRequestId: b.key });
  });

  it("a missing entry with no refund line is not treated as a refund", async () => {
    const b = await book();
    await Wallet.updateOne({ userId: b.d.id }, { $pull: { requestHolds: { key: b.key } } });
    await sweepOnce();
    expect(await live(b.d.id)).toHaveLength(1);
  });
});

describe("orphans past their slot time are cleaned up with no user traffic", () => {
  it("the sweep voids a time-lapsed orphan on its own; a normal expired booking is left to its normal expiry and refunded once", async () => {
    const o = await orphan();
    await pastSlot(o.id);
    const normalOne = await book();
    await pastSlot(normalOne.id);
    const before = await notices(o.d.id);
    await sweepOnce(); // no request of any kind reaches the API
    await expectVoided(o);
    expect(await notices(o.d.id)).toBe(before);
    expect(await Booking.findById(normalOne.id).lean()).toMatchObject({ status: "pending", holdsSlot: true }); // the sweep does not expire it
    // Normal expiry still works as before: refunded once, driver told once.
    await bookingService.expireStale();
    await bookingService.expireStale();
    expect(await Booking.findById(normalOne.id).lean()).toMatchObject({ status: "rejected", holdsSlot: false });
    expect(await balance(normalOne.d)).toBe(START);
    expect(await refundLines(normalOne.d.id)).toBe(1);
    expect(await Notification.countDocuments({ userId: normalOne.d.id, title: /not confirmed/i })).toBe(1);
    await sweepOnce();
    expect(await balance(normalOne.d)).toBe(START);
  });

  it("expiry running on a time-lapsed orphan before the sweep does not refund it", async () => {
    const o = await orphan();
    await pastSlot(o.id);
    await bookingService.expireStale();
    await sweepOnce();
    await expectVoided(o);
    expect(await Notification.countDocuments({ userId: o.d.id, title: /not confirmed/i })).toBe(0);
  });
});

describe("the sweep matches a booking to its own hold cycle", () => {
  /** An orphan voided by the sweep, then the key reused: the new booking is cycle 1. Returns the new booking. */
  async function reused() {
    const o = await orphan();
    await sweepOnce();
    await expectVoided(o);
    const retry = await o.d.agent.post("/bookings").send(o.req).expect(201);
    const row = await Booking.findById(retry.body.data.booking.id).lean();
    expect(row!.holdCycle).toBe(1);
    expect(await holdOf(o.d.id, o.key)).toMatchObject({ state: "settled", cycle: 1 });
    return { o, fresh: row! };
  }

  it("old cycle released, new cycle settled: the new booking stays live", async () => {
    const { o, fresh } = await reused();
    await sweepOnce();
    await sweepOnce();
    expect(await Booking.findById(fresh._id).lean()).toMatchObject({ status: "pending", holdsSlot: true });
    expect(await balance(o.d)).toBe(START - FEE);
  });

  it("old cycle released, new cycle held: the new booking stays live", async () => {
    const { o, fresh } = await reused();
    await Wallet.updateOne({ userId: o.d.id, "requestHolds.key": o.key }, { $set: { "requestHolds.$.state": "held" } });
    await sweepOnce();
    expect(await Booking.findById(fresh._id).lean()).toMatchObject({ status: "pending", holdsSlot: true });
  });

  it("a released hold of an older cycle does not match a newer booking", async () => {
    const b = await book();
    await Booking.updateOne({ _id: b.id }, { holdCycle: 1 }); // this booking was funded in cycle 1...
    await Wallet.updateOne({ userId: b.d.id, "requestHolds.key": b.key }, { $set: { "requestHolds.$.state": "released", "requestHolds.$.cycle": 0 } }); // ...the entry shown is cycle 0's
    await sweepOnce();
    expect(await live(b.d.id)).toHaveLength(1);
  });

  it("the current cycle released: its orphan is voided", async () => {
    const { o, fresh } = await reused();
    const repo = new WalletRepository();
    expect(await repo.releaseForBooking(o.d.id, FEE, o.key, 1)).not.toBeNull();
    await sweepOnce();
    expect(await Booking.findById(fresh._id).lean()).toMatchObject({ status: "cancelled", holdsSlot: false });
  });

  it("an old-cycle booking is voided once the entry has moved to a newer cycle, and cannot release the newer fee", async () => {
    const o = await orphan(); // cycle 0, released
    await Wallet.updateOne({ userId: o.d.id, "requestHolds.key": o.key }, { $set: { "requestHolds.$.cycle": 1, "requestHolds.$.state": "held" } });
    // Closing the old booking must not touch the newer cycle's held fee.
    const row = await Booking.findById(o.id).lean();
    expect(await bookingService.close(row!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" })).toBeNull();
    expect(await holdOf(o.d.id, o.key)).toMatchObject({ state: "held", cycle: 1 });
    expect(await Booking.findById(o.id).lean()).toMatchObject({ holdsSlot: false });
  });

  it("the cycle-0 release of a funded old booking cannot flip a newer cycle's entry", async () => {
    const b = await book();
    await Wallet.updateOne({ userId: b.d.id, "requestHolds.key": b.key }, { $set: { "requestHolds.$.cycle": 1 } });
    expect(await new WalletRepository().releaseForBooking(b.d.id, FEE, b.key, 0)).toBeNull();
    expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "settled", cycle: 1 });
  });

  it("a retry racing the sweep never voids the booking it creates", async () => {
    for (let round = 0; round < 4; round++) {
      const o = await orphan();
      const results = await Promise.all([o.d.agent.post("/bookings").send(o.req), sweepOnce(), sweepOnce(), o.d.agent.post("/bookings").send(o.req)]);
      expect((results[0] as { status: number }).status).toBeLessThan(500);
      const liveNow = await live(o.d.id);
      // Either the retry finished (one live booking, new cycle) or it is still to be retried; the old orphan is gone either way.
      expect(liveNow.length).toBeLessThanOrEqual(1);
      expect(await Booking.findById(o.id).lean()).toMatchObject({ holdsSlot: false });
      const again = await o.d.agent.post("/bookings").send(o.req);
      expect([200, 201]).toContain(again.status);
      const final = await live(o.d.id);
      expect(final).toHaveLength(1);
      expect(final[0]!.holdCycle).toBe(1);
      await sweepOnce();
      expect(await live(o.d.id)).toHaveLength(1);
      expect(await balance(o.d)).toBe(START - FEE);
      expect(await refundLines(o.d.id)).toBe(1);
    }
  });
});
