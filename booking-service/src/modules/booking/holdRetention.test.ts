/*
 * The wallet's record of a booking fee must outlive every worker that could still act on it, however late, and however much
 * the wallet has been used since. Over HTTP against a throwaway MongoDB; the later activity is real keyed fees, and each
 * stalled worker is held at one step until the others have finished, so every interleaving happens every time.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn, createAccount } = await setupIntegration("evspot_hold_retention_test");
const { Types } = await import("mongoose");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { HoldReconciler, HOLD_ABANDONED_AFTER_MS } = await import("./jobs/holdReconciler");
const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { bookingService } = await import("../../test/dependencies");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const FEE = 3000;
const START = 50_000;

let codes = 2500;
let slots = 0;
let keys = 0;
let stationId: string;

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  stationId = (
    await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId: owner.id,
      name: "Retention Hub",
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

const nextSlot = () => {
  const n = slots++;
  const d = new Date(Date.now() + IST + (2 + Math.floor(n / 12)) * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8 + (n % 12)) - IST).toISOString();
};
async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-HR-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const request = (d: D) => ({ socCurrent: 20, socTarget: 80, stationId, carId: d.carId, startsAt: nextSlot(), chargerIndex: 0, clientRequestId: `retention-key-${String(++keys).padStart(6, "0")}` });
type Req = ReturnType<typeof request>;
const post = (d: D, req: object) =>
  d.agent
    .post("/bookings")
    .send(req)
    .then((r) => r);

const wallets = new WalletService(new WalletRepository(), false);
/** 205 later keyed fees on this wallet, each taken and settled: more than the 200 entries the wallet used to keep. Net zero. */
async function laterActivity(userId: string, n = 205) {
  await new WalletRepository().credit(userId, n * FEE);
  for (let i = 0; i < n; i++) {
    const key = `later-${userId}-${++keys}-000000000000`;
    await wallets.payForRequest(userId, FEE, new Types.ObjectId(), key, 1);
    await wallets.settleRequest(userId, key, 1);
  }
}
/** What a wallet looks like where an older server already dropped the entry. */
const dropEntry = (userId: string, key: string) => Wallet.updateOne({ userId }, { $pull: { requestHolds: { key } } });

const balance = async (userId: string) => (await Wallet.findOne({ userId }))!.balancePaise;
const liveOf = (userId: string) => Booking.find({ userId, holdsSlot: true });
const lines = async (userId: string, key: string, type: "booking" | "refund") => WalletTransaction.countDocuments({ userId, type, requestKey: { $regex: `^${key}#` } });

/** Holds the next call of a method at its start until `open()`. */
function pauseNext(proto: object, method: string) {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  let reached!: () => void;
  const arrived = new Promise<void>((r) => (reached = r));
  const target = proto as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const original = target[method]!;
  vi.spyOn(target, method).mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
    reached();
    await opened;
    return await original.apply(this, args);
  });
  return { arrived, open };
}
const leaseOver = (d: D, req: Req) => BookingRequest.updateOne({ userId: d.id, clientRequestId: req.clientRequestId }, { $set: { leaseUntil: new Date(Date.now() - 1000) } });
/** The next booking insert finds the slot taken, after the fee has been taken: a real refusal with a fee to give back. */
const slotTakenOnce = () => vi.spyOn(BookingRepository.prototype, "create").mockRejectedValueOnce(Object.assign(new Error("E11000 duplicate key"), { code: 11000, keyPattern: { stationId: 1 } }));
const reject = async (bookingId: unknown) =>
  bookingService.close((await Booking.findById(bookingId).lean())!, { status: "rejected", note: "no", from: ["pending"], refundPaise: FEE, refundNote: "refund" });

describe("a request that stalled before taking the fee, after another finished it", () => {
  it("takes nothing when it wakes, even after much later wallet activity", async () => {
    const d = await driver();
    const req = request(d);
    const stall = pauseNext(WalletRepository.prototype, "holdForRequest");
    const slow = post(d, req);
    await stall.arrived;
    await leaseOver(d, req);
    expect((await post(d, req)).status).toBe(201);
    await laterActivity(d.id);
    stall.open();
    await slow;
    expect(await balance(d.id)).toBe(START - FEE);
    expect(await liveOf(d.id)).toHaveLength(1);
    expect(await lines(d.id, req.clientRequestId, "booking")).toBe(1);
  });

  it("several of them, woken together after a restart's reconciler has run, take nothing", async () => {
    const d = await driver();
    const req = request(d);
    const running: Promise<unknown>[] = [];
    const stalls = [];
    for (let i = 0; i < 3; i++) {
      const stall = pauseNext(WalletRepository.prototype, "holdForRequest");
      running.push(post(d, req));
      await stall.arrived;
      await leaseOver(d, req);
      stalls.push(stall);
    }
    expect((await post(d, req)).status).toBe(201);
    await laterActivity(d.id);
    // A freshly started reconciler, long after: nothing is left for it to do.
    const restarted = new HoldReconciler(
      new BookingRepository(),
      new BookingRequestRepository(),
      wallets,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
      0,
      () => new Date(Date.now() + 2 * HOLD_ABANDONED_AFTER_MS),
    );
    expect(await restarted.sweep()).toMatchObject({ released: 0, failed: 0 });
    for (const stall of stalls) stall.open();
    await Promise.all(running);
    expect(await balance(d.id)).toBe(START - FEE);
    expect(await liveOf(d.id)).toHaveLength(1);
  });
});

describe("a key used again after its refused fee", () => {
  it("has its own history lines, stays a funded booking, and is refunded once when the owner rejects it", async () => {
    const d = await driver();
    const req = request(d);
    slotTakenOnce();
    expect((await post(d, req)).status).toBe(409);
    expect(await balance(d.id)).toBe(START);
    await laterActivity(d.id);

    const booked = await post(d, req);
    expect(booked.status).toBe(201);
    expect(await lines(d.id, req.clientRequestId, "booking")).toBe(2); // one for each time money left the wallet
    await laterActivity(d.id);
    await bookingService.reconcileOrphans(500);
    await bookingService.reconcileOrphans(500);
    expect(await liveOf(d.id)).toHaveLength(1); // the old refund line does not make the new booking unfunded

    expect(await reject(booked.body.data.booking.id)).not.toBeNull();
    expect(await balance(d.id)).toBe(START);
    expect(await lines(d.id, req.clientRequestId, "refund")).toBe(2);
  });

  it("the same where an older server had already dropped the refused entry", async () => {
    const d = await driver();
    const req = request(d);
    slotTakenOnce();
    expect((await post(d, req)).status).toBe(409);
    await dropEntry(d.id, req.clientRequestId);

    const booked = await post(d, req);
    expect(booked.status).toBe(201);
    expect(await lines(d.id, req.clientRequestId, "booking")).toBe(2);
    await dropEntry(d.id, req.clientRequestId);
    await bookingService.reconcileOrphans(500);
    expect(await liveOf(d.id)).toHaveLength(1);
    expect(await reject(booked.body.data.booking.id)).not.toBeNull();
    expect(await balance(d.id)).toBe(START);
    expect(await lines(d.id, req.clientRequestId, "refund")).toBe(2);
  });
});

describe("a refund for a booking whose entry an older server dropped", () => {
  for (const workers of [1, 4]) {
    it(`is credited once though ${workers} other worker(s) stalled before crediting and much happened meanwhile`, async () => {
      const d = await driver();
      const req = request(d);
      const booked = await post(d, req);
      const id = booked.body.data.booking.id as string;
      await dropEntry(d.id, req.clientRequestId);
      const refund = () => wallets.refundBookingFee(d.id, FEE, new Types.ObjectId(id), req.clientRequestId, 0, "refund");
      const stalls = [];
      const running = [];
      for (let i = 0; i < workers; i++) {
        const stall = pauseNext(WalletRepository.prototype, "creditUntracked");
        running.push(refund());
        await stall.arrived;
        stalls.push(stall);
      }
      expect((await refund()).status).toBe("refunded");
      await laterActivity(d.id);
      for (const stall of stalls) stall.open();
      expect((await Promise.all(running)).map((r) => r.status)).toEqual(Array(workers).fill("already"));
      expect((await refund()).status).toBe("already"); // one that only starts now
      expect(await balance(d.id)).toBe(START);
      expect(await lines(d.id, req.clientRequestId, "refund")).toBe(1);
    });
  }
});

describe("workers that only start after much later activity", () => {
  it("a retry replays the booking, and repeated sweeps and refunds move nothing", async () => {
    const d = await driver();
    const req = request(d);
    const booked = await post(d, req);
    await laterActivity(d.id);
    const again = await Promise.all([post(d, req), post(d, req), post(d, req)]);
    expect(again.map((r) => r.body.data.booking.id)).toEqual(Array(3).fill(booked.body.data.booking.id));
    await Promise.all([bookingService.reconcileOrphans(500), bookingService.reconcileOrphans(500)]);
    expect(await balance(d.id)).toBe(START - FEE);
    await reject(booked.body.data.booking.id);
    await laterActivity(d.id);
    await Promise.all([reject(booked.body.data.booking.id), bookingService.reconcileOrphans(500)]);
    expect((await post(d, req)).status).toBeLessThan(500);
    expect(await balance(d.id)).toBe(START);
    expect(await lines(d.id, req.clientRequestId, "refund")).toBe(1);
  });
});
