/*
 * Crash recovery of the ₹30 booking fee, over HTTP against a throwaway MongoDB, for requests with a key (web and agent) and
 * without one. A "death" is a step that throws with the cleanup switched off, so the database is left as a dead process would
 * leave it; time is moved by giving the reconciler a clock, so no test waits.
 */
import mongoose from "mongoose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_hold_reconciler_test");
const { Station } = await import("../../../../station-service/src/models/station/station.model");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
const { HoldReconciler, HOLD_ABANDONED_AFTER_MS } = await import("./jobs/holdReconciler");
const { Wallet, WalletTransaction } = await import("../../../../wallet-service/src/test/walletModels");
const { WalletRepository } = await import("../../../../wallet-service/src/repositories/wallet.repository");
const { WalletService } = await import("../../../../wallet-service/src/services/wallet/wallet.service");
const { listPendingObligations } = await import("../payment/pendingObligations");

const HOUR = 3_600_000;
const MIN = 60_000;
const IST = 330 * MIN;
const FEE = 3000;
const START = 50_000;

let codes = 1200;
let slots = 0;
let stationId: string;
let ownerAgent: Agent;

/** A different slot every time, so no test meets another's booking. */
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
const request = (d: D, extra: Record<string, unknown> = {}) => ({ socCurrent: 20, socTarget: 80, stationId, carId: d.carId, startsAt: nextSlot(), chargerIndex: 0, ...extra });
let keys = 0;
const newKey = () => `hold-test-key-${String(++keys).padStart(6, "0")}`;
/** The two ways a request arrives. */
const KINDS = [
  ["with a key", () => ({ clientRequestId: newKey() })],
  ["without a key", () => ({})],
] as const;

const balance = async (d: D) => (await Wallet.findOne({ userId: d.id }))!.balancePaise;
const holds = async (d: D) => (await Wallet.findOne({ userId: d.id }).select("+requestHolds").lean())?.requestHolds ?? [];
const bookingsOf = (d: D) => Booking.countDocuments({ userId: d.id });
const lines = async (d: D) => [await WalletTransaction.countDocuments({ userId: d.id, type: "booking" }), await WalletTransaction.countDocuments({ userId: d.id, type: "refund" })];
const record = async (d: D) => (await BookingRequest.findOne({ userId: d.id }).lean())!;
const expireLeases = () => BookingRequest.updateMany({ state: "processing" }, { leaseUntil: new Date(Date.now() - 1000) });

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const reconciler = (laterMs = 0, logger = log()) =>
  new HoldReconciler(new BookingRepository(), new BookingRequestRepository(), new WalletService(new WalletRepository(), true), logger, 1000, () => new Date(Date.now() + laterMs));
/** A pass once every fee held now is old enough (and every lease is over). */
const DUE = HOLD_ABANDONED_AFTER_MS + 1000;
const sweep = (later = DUE) => reconciler(later).sweep();

const died = () => new Error("process died");
/** A dead process abandons no claim. */
const dead = () => vi.spyOn(BookingRequestRepository.prototype, "abandon").mockResolvedValue(false);
/** Sends the request of a process that dies right after the fee is taken: no history line, no booking, the claim left open. */
async function dieAfterDebit(d: D, req: object) {
  dead();
  vi.spyOn(WalletRepository.prototype, "recordOnce").mockRejectedValueOnce(died());
  expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
  vi.restoreAllMocks();
}
/** The booking is saved, then the process dies before settling the fee or answering. (The error stands in for the death.) */
function dieAfterInsert() {
  dead();
  const create = BookingRepository.prototype.create;
  vi.spyOn(BookingRepository.prototype, "create").mockImplementationOnce(async function (this: InstanceType<typeof BookingRepository>, data) {
    await create.call(this, data);
    throw died();
  });
  vi.spyOn(BookingRepository.prototype, "stateOfId").mockRejectedValueOnce(died());
}
function pauseNext<T extends object>(proto: T, method: string) {
  const original = (proto as Record<string, (...a: unknown[]) => unknown>)[method]!;
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  let reached!: () => void;
  const arrived = new Promise<void>((r) => (reached = r));
  vi.spyOn(proto as any, method as any).mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
    reached();
    await gate;
    return await original.apply(this, args);
  } as never);
  return { arrived, open };
}

beforeAll(async () => {
  const owner = await createAccount({ role: "owner" });
  ownerAgent = await signIn(owner);
  const s = await Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId: owner.id,
    name: "Hold Hub",
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  stationId = s.id;
});
// Each test starts with no fee left over from another.
beforeEach(async () => {
  await Promise.all([Wallet.updateMany({}, { $set: { requestHolds: [] } }), BookingRequest.deleteMany({})]);
});
afterEach(() => vi.restoreAllMocks());

describe.each(KINDS)("a request %s", (_name, extra) => {
  it("that died after the debit keeps the fee until 10 minutes have passed, then gets it back once", async () => {
    const d = await driver();
    await dieAfterDebit(d, request(d, extra()));
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 0, [0, 0]]);
    const at = (await holds(d))[0]!.at!.getTime();

    const justBefore = new HoldReconciler(
      new BookingRepository(),
      new BookingRequestRepository(),
      new WalletService(new WalletRepository(), true),
      log(),
      1000,
      () => new Date(at + HOLD_ABANDONED_AFTER_MS - 1),
    );
    expect(await justBefore.sweep()).toEqual({ released: 0, settled: 0, failed: 0 });
    expect(await balance(d)).toBe(START - FEE);

    const onTime = new HoldReconciler(
      new BookingRepository(),
      new BookingRequestRepository(),
      new WalletService(new WalletRepository(), true),
      log(),
      1000,
      () => new Date(at + HOLD_ABANDONED_AFTER_MS),
    );
    expect(await onTime.sweep()).toEqual({ released: 1, settled: 0, failed: 0 });
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START, 0, [1, 1]]);
    expect((await record(d)).state).toBe("closed");
    expect(await sweep(DUE * 2)).toEqual({ released: 0, settled: 0, failed: 0 });
    expect(await balance(d)).toBe(START);
  });

  it("that died after saving the booking is settled, never refunded", async () => {
    const d = await driver();
    dieAfterInsert();
    expect((await d.agent.post("/bookings").send(request(d, extra()))).status).toBe(500);
    vi.restoreAllMocks();
    expect((await holds(d))[0]!.state).toBe("held");
    expect(await sweep()).toEqual({ released: 0, settled: 1, failed: 0 });
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
    expect([(await holds(d))[0]!.state, (await record(d)).state]).toEqual(["settled", "done"]);
  });

  it("whose save reports an error although the booking was stored succeeds, with the fee kept", async () => {
    const d = await driver();
    const create = BookingRepository.prototype.create;
    vi.spyOn(BookingRepository.prototype, "create").mockImplementationOnce(async function (this: InstanceType<typeof BookingRepository>, data) {
      await create.call(this, data);
      throw Object.assign(new Error("connection reset"), { name: "MongoNetworkError" });
    });
    const res = await d.agent.post("/bookings").send(request(d, extra()));
    expect(res.status).toBe(201);
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
    expect((await holds(d))[0]!.state).toBe("settled");
  });

  it("whose save fails refunds only after making a late write impossible", async () => {
    const d = await driver();
    let written: Record<string, unknown> | undefined;
    vi.spyOn(BookingRepository.prototype, "create").mockImplementationOnce(async (data) => {
      written = data as Record<string, unknown>;
      throw new Error("timed out");
    });
    expect((await d.agent.post("/bookings").send(request(d, extra()))).status).toBe(500);
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START, 0, [1, 1]]);
    // The write that "timed out" arrives after all.
    await expect(Booking.create(written!)).rejects.toMatchObject({ code: 11000 });
    expect(await bookingsOf(d)).toBe(0);
  });

  it("that is only stalled, not dead, cannot save its booking once the fee was returned", async () => {
    const d = await driver();
    const pause = pauseNext(BookingRepository.prototype, "create");
    const running = d.agent
      .post("/bookings")
      .send(request(d, extra()))
      .then((r) => r);
    await pause.arrived;
    expect(await sweep()).toEqual({ released: 1, settled: 0, failed: 0 });
    pause.open();
    const res = await running;
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REQUEST_IN_PROGRESS");
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START, 0, [1, 1]]);
  });

  it("whose booking lands while the reconciler is about to fence its id is settled", async () => {
    const d = await driver();
    const insert = pauseNext(BookingRepository.prototype, "create");
    const running = d.agent
      .post("/bookings")
      .send(request(d, extra()))
      .then((r) => r);
    await insert.arrived;
    const fence = pauseNext(BookingRepository.prototype, "fenceId");
    const pass = sweep();
    await fence.arrived;
    insert.open();
    await running;
    fence.open();
    expect(await pass).toMatchObject({ released: 0, failed: 0 });
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
  });

  it("with a live claim is left alone however old its fee is", async () => {
    const d = await driver();
    await dieAfterDebit(d, request(d, extra()));
    await BookingRequest.updateMany({}, { leaseUntil: new Date(Date.now() + 24 * HOUR) });
    expect(await sweep(HOUR)).toEqual({ released: 0, settled: 0, failed: 0 });
    expect([await balance(d), (await holds(d))[0]!.state, (await record(d)).state]).toEqual([START - FEE, "held", "processing"]);
  });

  it("returns the fee exactly once when many reconcilers run at once", async () => {
    const drivers = await Promise.all([driver(), driver(), driver()]);
    for (const d of drivers) await dieAfterDebit(d, request(d, extra()));
    const passes = await Promise.all(Array.from({ length: 8 }, () => sweep()));
    // At least one per fee: a pass that finds the fee back but its history not yet written finishes it, and counts it too.
    // That it came back once is checked on the wallets below.
    expect(passes.reduce((n, p) => n + p.released, 0)).toBeGreaterThanOrEqual(3);
    expect(passes.reduce((n, p) => n + p.failed, 0)).toBe(0);
    for (const d of drivers) expect([await balance(d), await lines(d)]).toEqual([START, [1, 1]]);
  });
});

describe("retries and late requests", () => {
  it("a retry before the reconciler finishes the booking with the one fee", async () => {
    const d = await driver();
    const req = request(d, { clientRequestId: newKey() });
    await dieAfterDebit(d, req);
    await expireLeases();
    expect((await d.agent.post("/bookings").send(req)).status).toBe(201);
    expect(await sweep()).toEqual({ released: 0, settled: 0, failed: 0 });
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
  });

  it("the same request after its fee was returned is refused as closed; a new key books normally", async () => {
    const d = await driver();
    const req = request(d, { clientRequestId: newKey() });
    await dieAfterDebit(d, req);
    await sweep();
    const late = await d.agent.post("/bookings").send(req);
    expect([late.status, late.body.code]).toEqual([409, "REQUEST_CLOSED"]);
    expect([await balance(d), await bookingsOf(d)]).toEqual([START, 0]);
    expect((await d.agent.post("/bookings").send({ ...req, clientRequestId: newKey() })).status).toBe(201);
    expect(await balance(d)).toBe(START - FEE);
  });

  // The history line's key is `<key>#<cycle>`, longer than the key itself.
  it("the longest key the API accepts books, and its abandoned fee can be returned", async () => {
    const d = await driver();
    const long = (c: string) => c.repeat(64);
    expect((await d.agent.post("/bookings").send(request(d, { clientRequestId: long("a") }))).status).toBe(201);
    await dieAfterDebit(d, request(d, { clientRequestId: long("b") }));
    expect(await sweep()).toEqual({ released: 1, settled: 0, failed: 0 });
    expect([await balance(d), await lines(d)]).toEqual([START - FEE, [2, 1]]);
  });

  it("the same key with different details is refused while the fee is held, and changes nothing", async () => {
    const d = await driver();
    const req = request(d, { clientRequestId: newKey() });
    await dieAfterDebit(d, req);
    const other = await d.agent.post("/bookings").send({ ...req, socTarget: 90 });
    expect([other.status, other.body.code]).toEqual([409, "IDEMPOTENCY_KEY_REUSED"]);
    expect([await balance(d), (await holds(d))[0]!.state]).toEqual([START - FEE, "held"]);
  });

  it("a booking recovered and then cancelled is refunded once, by the cancellation", async () => {
    const d = await driver();
    dieAfterInsert();
    await d.agent.post("/bookings").send(request(d));
    vi.restoreAllMocks();
    const b = (await Booking.findOne({ userId: d.id }))!;
    await ownerAgent.patch(`/owner/bookings/${b.id}/reject`).send({ reason: "Charger is out of service" }).expect(200);
    expect(await sweep()).toMatchObject({ released: 0, settled: 1 });
    expect([await balance(d), await lines(d)]).toEqual([START, [1, 1]]);
  });
});

describe("a reconciler that stops part-way", () => {
  const steps = [
    ["before taking the request over", BookingRequestRepository.prototype, "takeOver"],
    ["before moving the hold", WalletRepository.prototype, "adoptHold"],
    ["before the fence", BookingRepository.prototype, "fenceId"],
    ["before closing the request", BookingRequestRepository.prototype, "seal"],
    ["before the credit", WalletRepository.prototype, "releaseAbandonedHold"],
    ["after the credit, before the history", WalletRepository.prototype, "recordOnce"],
    ["before noting the history is written", WalletRepository.prototype, "clearHoldWork"],
  ] as const;

  it.each(steps)("%s: a later pass, as after a restart, returns the fee exactly once", async (_name, proto, method) => {
    const d = await driver();
    await dieAfterDebit(d, request(d));
    vi.spyOn(proto as any, method as any).mockRejectedValueOnce(died() as never);
    vi.spyOn(WalletRepository.prototype, "deferHold").mockRejectedValue(died()); // a dead process records nothing
    expect(await sweep()).toMatchObject({ released: 0, failed: 1 });
    vi.restoreAllMocks();
    expect(await sweep(DUE + 2 * MIN)).toEqual({ released: 1, settled: 0, failed: 0 });
    expect(await sweep(DUE + 4 * MIN)).toEqual({ released: 0, settled: 0, failed: 0 });
    expect([await balance(d), await bookingsOf(d), await lines(d), (await holds(d))[0]!.owesLines]).toEqual([START, 0, [1, 1], undefined]);
  });

  it("after the fence, a retry that gets there first still books, under a new id", async () => {
    const d = await driver();
    const req = request(d, { clientRequestId: newKey() });
    await dieAfterDebit(d, req);
    const fenced = (await record(d)).bookingId.toString();
    vi.spyOn(BookingRequestRepository.prototype, "seal").mockRejectedValueOnce(died());
    await sweep();
    vi.restoreAllMocks();
    await expireLeases();
    const res = await d.agent.post("/bookings").send(req);
    expect(res.status).toBe(201);
    expect(res.body.data.booking.id).not.toBe(fenced);
    expect([await balance(d), await bookingsOf(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
  });
});

describe("failures and visibility", () => {
  it("a fee that cannot be returned is recorded, logged, backed off, and holds up no other", async () => {
    const bad = await driver();
    const good = await driver();
    await dieAfterDebit(bad, request(bad));
    await dieAfterDebit(good, request(good));
    const release = WalletRepository.prototype.releaseAbandonedHold;
    vi.spyOn(WalletRepository.prototype, "releaseAbandonedHold").mockImplementation(function (this: InstanceType<typeof WalletRepository>, userId, ...rest) {
      return userId === bad.id ? Promise.reject(new Error("this wallet cannot be written")) : release.call(this, userId, ...rest);
    });
    const logger = log();
    expect(await reconciler(DUE, logger).sweep()).toEqual({ released: 1, settled: 0, failed: 1 });
    expect(await balance(good)).toBe(START);
    expect((await holds(bad))[0]).toMatchObject({ state: "held", attempts: 1, lastError: "Error: this wallet cannot be written" });
    expect(logger.warn).toHaveBeenCalledWith("Obligation failed, will retry", expect.objectContaining({ obligation: "booking_fee_hold", attempts: 1 }));
    expect(await reconciler(DUE, logger).sweep()).toEqual({ released: 0, settled: 0, failed: 0 }); // waiting its turn
    const report = await listPendingObligations(new Date(Date.now() + HOUR));
    expect(report.filter((i) => i.obligation === "booking_fee_hold")).toMatchObject([{ stuck: true, attempts: 1 }]);
    vi.restoreAllMocks();
    expect(await sweep(DUE + 2 * MIN)).toMatchObject({ released: 1, failed: 0 });
    expect(await balance(bad)).toBe(START);
  });

  it("a fee from before its time was kept is never returned by itself, only reported", async () => {
    const d = await driver();
    await dieAfterDebit(d, request(d));
    await Wallet.collection.updateOne({ userId: new mongoose.Types.ObjectId(d.id) }, { $unset: { "requestHolds.0.at": "", "requestHolds.0.bookingId": "" } });
    expect(await sweep(30 * 24 * HOUR)).toEqual({ released: 0, settled: 0, failed: 0 });
    expect(await balance(d)).toBe(START - FEE);
    const report = await listPendingObligations(new Date(Date.now() + HOUR));
    expect(report.map((i) => [i.obligation, i.stuck])).toContainEqual(["booking_fee_hold", true]);
  });

  it("a fence is invisible to the driver, the station and the slot", async () => {
    const d = await driver();
    const req = request(d);
    await dieAfterDebit(d, req);
    await sweep();
    expect((await d.agent.get("/bookings").expect(200)).body.data.bookings).toEqual([]);
    expect(await Booking.collection.countDocuments({ voidedRequest: { $exists: true } })).toBeGreaterThan(0);
    expect((await d.agent.post("/bookings").send(req)).status).toBe(201); // the slot is free
  });
});
