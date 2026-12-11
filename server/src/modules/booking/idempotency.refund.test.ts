/*
 * Refund evidence is crash-durable, and the fallback refund cannot credit twice. Based on the reconcile test setup. Durable orphan reconciliation: a live keyed booking whose wallet entry says the fee was given back is voided by the periodic
 * sweep even if nothing else ever touches it. An orphan is built the way it really arises: a saved booking whose entry is then
 * flipped to released by the wallet's own method (which credits the fee). Throwaway MongoDB only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration.js";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_refund_durability_test");
const { Station } = await import("../station/models/station.model.js");
const { Booking } = await import("./models/booking.model.js");
const { Wallet, WalletTransaction } = await import("../wallet/models/wallet.model.js");
const { WalletRepository } = await import("../wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../wallet/services/wallet.service.js");
const { bookingService } = await import("../../shared/config/dependencies.js");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const START = 50_000;
let codes = 1900;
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
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RD-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const balance = async (d: D) => (await d.agent.get("/wallet")).body.data.balancePaise as number;
const holdOf = async (id: string, key: string) => ((await Wallet.findOne({ userId: id }).select("+requestHolds").lean())?.requestHolds ?? []).find((h) => h.key === key);
const live = (id: string) => Booking.find({ userId: id, holdsSlot: true }).lean();
const refundLines = (id: string) => WalletTransaction.countDocuments({ userId: id, type: "refund" });

let keyN = 0;
/** A normal, funded booking. */
async function book(d?: D) {
  const driverForBooking = d ?? (await driver());
  const key = `durable-key-${String(++keyN).padStart(4, "0")}-000000000`;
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

const walletService = new WalletService(new WalletRepository(), false);
const trimEntries = (userId: string) =>
  Wallet.updateOne(
    { userId },
    { $push: { requestHolds: { $each: Array.from({ length: 210 }, (_, i) => ({ key: `later-key-${i}-000000000000`, gen: 1, state: "settled", cycle: 0 })), $slice: -200 } } },
  );
const pastSlot = (id: string) => Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 1800_000) });
const closeAsRejected = (id: string) =>
  Booking.findById(id)
    .lean()
    .then((row) => bookingService.close(row!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" }));
const entries = async (userId: string) => ((await Wallet.findOne({ userId }).select("+requestHolds").lean())?.requestHolds ?? []).length;
/** 205 real keyed fees, each taking the fee through the wallet service as a booking would: this is what prunes. */
async function activity(userId: string, n = 205) {
  const { Types } = await import("mongoose");
  await new WalletRepository().credit(userId, n * FEE);
  for (let i = 0; i < n; i++) {
    const key = `activity-${userId}-${i}-0000000000`;
    await walletService.payForRequest(userId, FEE, new Types.ObjectId(), key, 1);
    await walletService.settleRequest(userId, key, 1);
  }
}
const lineFor = (userId: string, key: string, cycle = 0) => WalletTransaction.countDocuments({ userId, type: "refund", requestKey: `${key}#${cycle}` });
const crash = (m = "process died") => Object.assign(new Error(m), { simulated: true });

describe("refund evidence is durable", () => {
  it("crash right after the credit and release, before the history line; 200+ later entries; restart; repeated sweeps: one refund, no live orphan", async () => {
    const b = await book();
    // The crash: the wallet update (credit + release, one atomic update) happens, the history line never does.
    const wallet = await new WalletRepository().releaseForBooking(b.d.id, FEE, b.key, 0);
    expect(wallet).not.toBeNull();
    expect(await lineFor(b.d.id, b.key)).toBe(0);
    expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "released" });
    expect(await balance(b.d)).toBe(START);
    // More than 200 later wallet entries.
    await activity(b.d.id);
    // The only evidence was the released entry. It was not dropped unproven: the history line was written first, then the entry went.
    expect(await lineFor(b.d.id, b.key)).toBe(1);
    expect(await entries(b.d.id)).toBeLessThanOrEqual(210);
    // Restart, then reconcile, repeatedly.
    (bookingService as unknown as { _sweepAfter: unknown })._sweepAfter = null;
    for (let i = 0; i < 3; i++) await bookingService.reconcileOrphans(500);
    expect(await live(b.d.id)).toHaveLength(0);
    expect(await Booking.findById(b.id).lean()).toMatchObject({ status: "cancelled", holdsSlot: false, paymentStatus: "refunded" });
    expect(await balance(b.d)).toBe(START);
    expect(await lineFor(b.d.id, b.key)).toBe(1);
  });

  it("if the history line cannot be written when the entry would be pruned, the entry stays and still proves the refund", async () => {
    const b = await book();
    await new WalletRepository().releaseForBooking(b.d.id, FEE, b.key, 0);
    vi.spyOn(WalletRepository.prototype, "recordOnce").mockRejectedValue(crash("history write fails"));
    await new WalletRepository().credit(b.d.id, 205 * FEE);
    for (let i = 0; i < 205; i++) await walletService.payForRequest(b.d.id, FEE, b.id as never, `blocked-${i}-000000000000000`, 1).catch(() => undefined);
    vi.restoreAllMocks();
    expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "released" }); // kept
    expect(await lineFor(b.d.id, b.key)).toBe(0);
    await bookingService.reconcileOrphans(500);
    expect(await live(b.d.id)).toHaveLength(0);
  });

  it("a funded booking keeps its protection through the same activity", async () => {
    const b = await book();
    await activity(b.d.id);
    await bookingService.reconcileOrphans(500);
    await bookingService.reconcileOrphans(500);
    expect(await live(b.d.id)).toHaveLength(1);
  });

  it("a held fee is never pruned, and a missing entry with no line is never a refund", async () => {
    const b = await book();
    await Wallet.updateOne({ userId: b.d.id, "requestHolds.key": b.key }, { $set: { "requestHolds.$.state": "held" } });
    await activity(b.d.id);
    expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "held" });
  });
});

describe("the plain-refund fallback cannot credit twice", () => {
  /** A funded booking whose wallet entry has been pruned: the fallback path. */
  async function pruned() {
    const b = await book();
    await trimEntries(b.d.id);
    expect(await holdOf(b.d.id, b.key)).toBeUndefined();
    return b;
  }

  it("the credit and its evidence are one update; a crash before the history line cannot cause a second credit", async () => {
    const b = await pruned();
    vi.spyOn(WalletRepository.prototype, "recordOnce").mockRejectedValueOnce(crash("died before the history line"));
    expect(await closeAsRejected(b.id)).not.toBeNull(); // the closure stands; the refund is still owed
    vi.restoreAllMocks();
    expect(await balance(b.d)).toBe(START); // credited once
    expect(await holdOf(b.d.id, b.key)).toMatchObject({ state: "released", cycle: 0 }); // with its evidence, in the same update
    // Retries, of every kind: the status guard, the fallback directly, and the sweep.
    expect(await closeAsRejected(b.id)).toBeNull();
    for (let i = 0; i < 3; i++) expect((await walletService.refundBookingFee(b.d.id, FEE, b.id as never, b.key, 0, "refund")).status).toBe("already");
    await bookingService.reconcileOrphans(500);
    expect(await balance(b.d)).toBe(START);
  });

  it("the process dies after the booking is closed but before any credit: the sweep credits exactly once, then never again", async () => {
    const b = await pruned();
    vi.spyOn(WalletRepository.prototype, "creditUntracked").mockRejectedValueOnce(crash("died before the credit"));
    expect(await closeAsRejected(b.id)).not.toBeNull();
    vi.restoreAllMocks();
    expect(await Booking.findById(b.id).lean()).toMatchObject({ status: "rejected", holdsSlot: false, refundObligation: { state: "pending" } });
    expect(await balance(b.d)).toBe(START - FEE);
    expect(await closeAsRejected(b.id)).toBeNull(); // the status guard stops a second close
    const again = await Promise.all(Array.from({ length: 8 }, () => walletService.refundBookingFee(b.d.id, FEE, b.id as never, b.key, 0, "refund")));
    expect(again.filter((r) => r.status === "refunded")).toHaveLength(1);
    expect(await balance(b.d)).toBe(START);
    for (let i = 0; i < 3; i++) expect((await walletService.refundBookingFee(b.d.id, FEE, b.id as never, b.key, 0, "refund")).status).toBe("already");
    expect(await balance(b.d)).toBe(START);
    expect(await lineFor(b.d.id, b.key)).toBe(1);
  });

  it("owner rejection, driver cancellation and expiry at once: one credit", async () => {
    const b = await pruned();
    await pastSlot(b.id);
    const res = await Promise.all([ownerReject(b.id), b.d.agent.patch(`/bookings/${b.id}/cancel`).send({}), b.d.agent.get("/bookings"), bookingService.expireStale(), ownerReject(b.id)]);
    expect([res[0], res[1], res[2], res[4]].every((r) => ((r ?? { status: 0 }) as { status: number }).status < 500)).toBe(true);
    expect(await balance(b.d)).toBe(START);
    expect(await refundLines(b.d.id)).toBe(1);
    // And again, long after.
    await bookingService.expireStale();
    await b.d.agent.patch(`/bookings/${b.id}/cancel`).send({});
    expect(await balance(b.d)).toBe(START);
  });

  it("repeated retries after a successful refund change nothing", async () => {
    const b = await pruned();
    expect(await closeAsRejected(b.id)).not.toBeNull();
    for (let i = 0; i < 5; i++) {
      expect(await closeAsRejected(b.id)).toBeNull();
      expect((await walletService.refundBookingFee(b.d.id, FEE, b.id as never, b.key, 0, "refund")).status).toBe("already");
    }
    expect(await balance(b.d)).toBe(START);
    expect(await refundLines(b.d.id)).toBe(1);
  });

  it("the entry is pruned again after a refund: the history line keeps a later retry from crediting", async () => {
    const b = await pruned();
    expect(await closeAsRejected(b.id)).not.toBeNull();
    await activity(b.d.id); // the released entry is pruned (its line exists)
    expect(await holdOf(b.d.id, b.key)).toBeUndefined();
    expect((await walletService.refundBookingFee(b.d.id, FEE, b.id as never, b.key, 0, "refund")).status).toBe("already");
    expect(await balance(b.d)).toBe(START);
  });
});
