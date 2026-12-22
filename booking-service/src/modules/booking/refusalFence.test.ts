/*
 * Once a booking request's fee has been given back, or the request closed, no worker with an older claim can save its
 * booking. Over HTTP against a throwaway MongoDB. Every race is staged: a worker is held at one step until the others have
 * finished, so each interleaving happens every time.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupIntegration } from "../../test/integration";

const { signedIn, createAccount } = await setupIntegration("evspot_refusal_fence_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
const { HoldReconciler, HOLD_ABANDONED_AFTER_MS } = await import("./jobs/holdReconciler");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const FEE = 3000;
const START = 50_000;

let codes = 1500;
let slots = 0;
let ownerId: string;
let stationId: string;

const newStation = async () =>
  (
    await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId,
      name: "Fence Hub",
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [
        { type: "CCS2", powerKw: 60 },
        { type: "CCS2", powerKw: 30 },
      ],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    })
  ).id as string;
const nextSlot = () => {
  const n = slots++;
  const d = new Date(Date.now() + IST + (2 + Math.floor(n / 12)) * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8 + (n % 12)) - IST).toISOString();
};
async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-RF-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
let keys = 0;
const request = (d: D, extra: Record<string, unknown> = {}) => ({
  socCurrent: 20,
  socTarget: 80,
  stationId,
  carId: d.carId,
  startsAt: nextSlot(),
  chargerIndex: 0,
  clientRequestId: `fence-test-key-${String(++keys).padStart(6, "0")}`,
  ...extra,
});
type Req = ReturnType<typeof request>;
const post = (d: D, req: object) =>
  d.agent
    .post("/bookings")
    .send(req)
    .then((r) => r);

const balance = async (d: D) => (await Wallet.findOne({ userId: d.id }))!.balancePaise;
const hold = async (d: D) => (await Wallet.findOne({ userId: d.id }).select("+requestHolds").lean())?.requestHolds?.[0];
const liveBookings = (d: D) => Booking.countDocuments({ userId: d.id, holdsSlot: true });
const bookingRows = (d: D) => Booking.countDocuments({ userId: d.id });
const lines = async (d: D) => [await WalletTransaction.countDocuments({ userId: d.id, type: "booking" }), await WalletTransaction.countDocuments({ userId: d.id, type: "refund" })];
const expireLease = (d: D) => BookingRequest.updateMany({ userId: d.id, state: "processing" }, { leaseUntil: new Date(Date.now() - 1000) });
const reconcile = () =>
  new HoldReconciler(
    new BookingRepository(),
    new BookingRequestRepository(),
    new WalletService(new WalletRepository(), true),
    { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    1000,
    () => new Date(Date.now() + HOLD_ABANDONED_AFTER_MS + 1000),
  ).sweep();
const reconcilers = () => Promise.all(Array.from({ length: 4 }, reconcile));

/** Holds the next call of `proto[method]` at its start until `open()`; `arrived` resolves when it gets there. */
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

/** Where worker A stalls: before the fee is taken, or after it, just before the insert. */
const STALLS = [
  ["after taking the fee", BookingRepository.prototype, "create"],
  ["before taking the fee", WalletService.prototype, "payForRequest"],
] as const;

/** Every way a request is refused for good: how to bring the refusal about, and how to take its cause away again. */
const REFUSALS: { name: string; code: string; cause: (d: D, req: Req) => Promise<() => Promise<unknown>> }[] = [
  {
    name: "the slot is taken",
    code: "SLOT_TAKEN",
    cause: async (_d, req) => {
      const taker = await driver();
      const res = await post(taker, { ...req, carId: taker.carId, clientRequestId: undefined });
      return () => taker.agent.patch(`/bookings/${res.body.data.booking.id}/cancel`).send({}).expect(200);
    },
  },
  {
    name: "the driver has another booking that hour",
    code: "DRIVER_ALREADY_BOOKED",
    cause: async (d, req) => {
      const res = await post(d, { ...req, stationId: await newStation(), clientRequestId: undefined });
      return () => d.agent.patch(`/bookings/${res.body.data.booking.id}/cancel`).send({}).expect(200);
    },
  },
  {
    name: "the station is no longer bookable",
    code: "NOT_FOUND",
    cause: async (_d, req) => {
      await Station.updateOne({ _id: req.stationId }, { blocked: true });
      return () => Station.updateOne({ _id: req.stationId }, { blocked: false });
    },
  },
];

beforeAll(async () => {
  ownerId = (await createAccount({ role: "owner" })).id;
  stationId = await newStation();
});
afterEach(() => vi.restoreAllMocks());

/**
 * A stalls at `proto[method]`; B retries the same request and is refused; the cause goes away and reconcilers run; A wakes.
 * A must not save a booking, and every paisa must be back.
 */
async function race(proto: object, method: string, cause: (d: D, req: Req) => Promise<() => Promise<unknown>>, code: string) {
  const d = await driver();
  const req = request(d, { stationId: await newStation() });
  const pause = pauseNext(proto, method);
  const a = post(d, req);
  await pause.arrived;
  await expireLease(d);
  const remove = await cause(d, req);
  const before = await balance(d);
  const b = await post(d, req);
  expect(b.body.code).toBe(code);
  await remove();
  await reconcilers();
  const freed = await balance(d);
  // Not even a booking that is cancelled afterwards: A's insert must be refused by the database.
  const rows = await bookingRows(d);
  pause.open();
  const answer = await a;
  expect([answer.status, answer.body.code]).toEqual([409, "REQUEST_IN_PROGRESS"]);
  await reconcilers();
  expect(await bookingRows(d)).toBe(rows);
  expect(await liveBookings(d)).toBe(0);
  expect(await Booking.countDocuments({ userId: d.id, clientRequestId: req.clientRequestId })).toBe(0);
  expect(await balance(d)).toBe(freed);
  const [debits, refunds] = await lines(d);
  // Whatever was taken for this request came back; only bookings of the test's own cause (cancelled too) add their pairs.
  expect(debits).toBe(refunds);
  return { d, req, before };
}

describe.each(STALLS)("a worker stalled %s", (_where, proto, method) => {
  it.each(REFUSALS)("cannot book once a retry was refused because $name", async ({ cause, code }) => {
    const { d, req } = await race(proto, method, cause, code);
    expect(await balance(d)).toBe(START);
    // The same key still works for a new attempt, which takes one fee.
    expect((await post(d, req)).status).toBe(201);
    expect([await balance(d), await liveBookings(d)]).toEqual([START - FEE, 1]);
  });
});

describe("the other refusal and the other interleavings", () => {
  it("a refusal for too little money: the stalled worker, finding money later, gives it straight back", async () => {
    const d = await driver();
    const req = request(d);
    const pause = pauseNext(WalletService.prototype, "payForRequest");
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    await Wallet.updateOne({ userId: d.id }, { balancePaise: 0 });
    expect((await post(d, req)).body.code).toBe("INSUFFICIENT_BALANCE");
    await Wallet.updateOne({ userId: d.id }, { balancePaise: START });
    pause.open();
    expect((await a).status).toBe(409);
    expect([await balance(d), await liveBookings(d), await lines(d), (await hold(d))!.state]).toEqual([START, 0, [1, 1], "released"]);
  });

  /** A is stalled before its insert, and B's refusal dies at `method` of `proto`, leaving its clean-up to others. */
  async function refusalThatDies(proto: object, method: string, answered: number) {
    const d = await driver();
    const req = request(d, { stationId: await newStation() });
    const pause = pauseNext(BookingRepository.prototype, "create");
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    const remove = await REFUSALS[0]!.cause(d, req);
    vi.spyOn(proto as any, method as any).mockRejectedValueOnce(new Error("process died") as never);
    expect((await post(d, req)).status).toBe(answered);
    return { d, req, a, pause, remove };
  }

  it("B's refund never happens and the reconciler gives the fee back: A still cannot book", async () => {
    const { d, a, pause, remove } = await refusalThatDies(WalletService.prototype, "refundForRequest", 500);
    expect([await balance(d), (await hold(d))!.state]).toEqual([START - FEE, "held"]);
    const passes = await reconcilers();
    expect(passes.reduce((n, p) => n + p.released, 0)).toBe(1);
    await remove();
    pause.open();
    expect((await a).status).toBe(409);
    expect([await balance(d), await bookingRows(d), await lines(d)]).toEqual([START, 0, [1, 1]]);
  });

  it("B gave the fee back and died before marking the request refused: A still cannot book, and a retry can", async () => {
    const { d, req, a, pause, remove } = await refusalThatDies(BookingRequestRepository.prototype, "fail", 409); // told to try again, not refused
    await remove();
    pause.open();
    expect((await a).status).toBe(409);
    expect([await balance(d), await liveBookings(d)]).toEqual([START, 0]);
    await expireLease(d);
    expect((await post(d, req)).status).toBe(201);
    expect([await balance(d), await liveBookings(d), await lines(d)]).toEqual([START - FEE, 1, [2, 1]]);
  });

  it("if the id cannot be fenced nothing is given back", async () => {
    const d = await driver();
    const req = request(d);
    await REFUSALS[0]!.cause(d, req);
    vi.spyOn(BookingRepository.prototype, "fenceId").mockRejectedValueOnce(new Error("database unreachable"));
    expect((await post(d, req)).status).toBe(500);
    expect([await balance(d), (await hold(d))!.state]).toEqual([START - FEE, "held"]);
    expect((await post(d, req)).body.code).toBe("SLOT_TAKEN");
    expect(await balance(d)).toBe(START);
  });

  it("A's booking lands while B is about to fence the id: B gives nothing back", async () => {
    const d = await driver();
    const req = request(d, { stationId: await newStation() });
    const insert = pauseNext(BookingRepository.prototype, "create");
    const a = post(d, req);
    await insert.arrived;
    await expireLease(d);
    // B is refused by a rule that changed, so it never tries the insert itself.
    await Station.updateOne({ _id: req.stationId }, { blocked: true });
    const fence = pauseNext(BookingRepository.prototype, "fenceId");
    const b = post(d, req);
    await fence.arrived;
    insert.open();
    expect((await a).status).toBe(201);
    fence.open();
    expect((await b).body.code).toBe("REQUEST_IN_PROGRESS");
    expect([await balance(d), await liveBookings(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
  });

  it("two stalled workers, many concurrent retries and reconcilers: nothing is booked and the fee returns once", async () => {
    const d = await driver();
    const req = request(d, { stationId: await newStation() });
    const first = pauseNext(BookingRepository.prototype, "create");
    const a1 = post(d, req);
    await first.arrived;
    await expireLease(d);
    const second = pauseNext(BookingRepository.prototype, "create");
    const a2 = post(d, req);
    await second.arrived;
    await expireLease(d);
    const remove = await REFUSALS[0]!.cause(d, req);
    const [retries] = await Promise.all([Promise.all(Array.from({ length: 8 }, () => post(d, req))), reconcilers()]);
    for (const r of retries) expect(["SLOT_TAKEN", "REQUEST_IN_PROGRESS", "REQUEST_CLOSED"]).toContain(r.body.code);
    await reconcilers(); // whatever the race left held is returned now
    expect(await balance(d)).toBe(START);
    await remove();
    first.open();
    second.open();
    for (const r of await Promise.all([a1, a2])) expect(r.status).toBe(409);
    await reconcilers();
    const [debits, refunds] = await lines(d);
    expect([await balance(d), await bookingRows(d), debits]).toEqual([START, 0, refunds]);
  });

  it("concurrent retries with the slot free make one booking with one fee, and the stalled worker adds none", async () => {
    const d = await driver();
    const req = request(d);
    const pause = pauseNext(BookingRepository.prototype, "create");
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    const retries = await Promise.all(Array.from({ length: 8 }, () => post(d, req)));
    expect(retries.filter((r) => r.status === 201)).toHaveLength(1);
    pause.open();
    expect([200, 409]).toContain((await a).status);
    expect([await balance(d), await bookingRows(d), await lines(d)]).toEqual([START - FEE, 1, [1, 0]]);
  });

  it("the agent's steps after a refusal are unchanged: close answers closed, and the key then books nothing", async () => {
    const d = await driver();
    const req = request(d);
    const remove = await REFUSALS[0]!.cause(d, req);
    expect((await post(d, req)).body.code).toBe("SLOT_TAKEN");
    await remove();
    const closed = await d.agent.post(`/bookings/requests/${req.clientRequestId}/close`).send({}).expect(200);
    expect(closed.body.data.outcome).toBe("closed");
    expect((await post(d, req)).body.code).toBe("REQUEST_CLOSED");
    expect([await balance(d), await bookingRows(d)]).toEqual([START, 0]);
  });
});

const DAY = 24 * HOUR;
/**
 * What MongoDB's TTL monitor would have removed by `at`, by the TTL indexes these collections really have. Applied at once,
 * so no test waits for the monitor or for time to pass.
 */
async function expireAsOf(at: number): Promise<void> {
  await Promise.all([Booking.init(), BookingRequest.init()]);
  for (const model of [Booking, BookingRequest]) {
    for (const index of await model.collection.indexes()) {
      if (index.expireAfterSeconds === undefined) continue;
      const field = Object.keys(index.key)[0]!;
      await model.collection.deleteMany({ ...(index.partialFilterExpression ?? {}), [field]: { $lt: new Date(at - index.expireAfterSeconds * 1000) } });
    }
  }
}
/** A wallet whose old keys an earlier server dropped: the strongest case, with nothing left there either. */
const forgetHolds = (d: D) => Wallet.updateOne({ userId: d.id }, { $set: { requestHolds: [] } });
const AGES = [
  ["31 days", 31 * DAY],
  ["ten years", 3650 * DAY],
] as const;

describe.each(AGES)("a worker that wakes after %s", (_age, age) => {
  it.each(STALLS)("stalled %s, cannot book what was refused", async (_where, proto, method) => {
    const d = await driver();
    const req = request(d, { stationId: await newStation() });
    const pause = pauseNext(proto, method);
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    const remove = await REFUSALS[0]!.cause(d, req);
    expect((await post(d, req)).body.code).toBe("SLOT_TAKEN");
    await remove();
    await expireAsOf(Date.now() + age);
    await forgetHolds(d);
    const rows = await bookingRows(d);
    pause.open();
    await a;
    expect([await bookingRows(d), await liveBookings(d), await balance(d)]).toEqual([rows, 0, START]);
  });

  it("without a key, cannot book the fee the reconciler returned", async () => {
    const d = await driver();
    const pause = pauseNext(BookingRepository.prototype, "create");
    const a = post(d, request(d, { clientRequestId: undefined }));
    await pause.arrived;
    expect((await reconcile()).released).toBe(1);
    await expireAsOf(Date.now() + age);
    pause.open();
    expect((await a).status).toBe(409);
    expect([await bookingRows(d), await balance(d)]).toEqual([0, START]);
  });

  it("cannot book under a key that has since been used again", async () => {
    const d = await driver();
    const req = request(d, { stationId: await newStation() });
    const pause = pauseNext(BookingRepository.prototype, "create");
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    await Station.updateOne({ _id: req.stationId }, { blocked: true });
    expect((await post(d, req)).body.code).toBe("NOT_FOUND");
    await expireAsOf(Date.now() + age);
    await forgetHolds(d);
    const later = await post(d, { ...req, stationId, startsAt: nextSlot() });
    expect(later.status).toBe(201);
    pause.open();
    await a;
    expect([await bookingRows(d), await liveBookings(d), await balance(d)]).toEqual([1, 1, START - FEE]);
    expect((await Booking.findOne({ userId: d.id }))!.id).toBe(later.body.data.booking.id);
  });

  it("is never told its key was closed while its claim is still open", async () => {
    const d = await driver();
    const req = request(d);
    const pause = pauseNext(WalletService.prototype, "payForRequest");
    const a = post(d, req);
    await pause.arrived;
    await expireLease(d);
    await expireAsOf(Date.now() + age);
    const close = await d.agent.post(`/bookings/requests/${req.clientRequestId}/close`).send({}).expect(200);
    pause.open();
    const answer = await a;
    // "closed" promises that nothing was or will be booked.
    expect({ outcome: close.body.data.outcome, booked: await bookingRows(d) }).not.toEqual({ outcome: "closed", booked: 1 });
    expect(close.body.data.outcome).toBe("unprovable");
    expect([answer.status, await bookingRows(d), await balance(d)]).toEqual([201, 1, START - FEE]);
  });
});

describe("retention", () => {
  it("still removes finished requests: booked, refused and closed", async () => {
    await BookingRequest.deleteMany({});
    const booked = await driver();
    expect((await post(booked, request(booked))).status).toBe(201);
    const refused = await driver();
    const req = request(refused);
    await REFUSALS[0]!.cause(refused, req);
    await post(refused, req);
    await booked.agent.post(`/bookings/requests/never-used-key-000000001/close`).send({}).expect(200);
    const abandoned = await driver();
    const fee = pauseNext(BookingRepository.prototype, "create");
    const a = post(abandoned, request(abandoned));
    await fee.arrived;
    await reconcile();
    fee.open();
    await a;
    const before = await BookingRequest.countDocuments();
    expect(before).toBeGreaterThanOrEqual(4);
    await expireAsOf(Date.now() + 29 * DAY);
    expect(await BookingRequest.countDocuments()).toBe(before);
    await expireAsOf(Date.now() + 31 * DAY);
    expect(await BookingRequest.find().lean()).toEqual([]);
  });

  it("starting the server removes an expiry that an earlier build put on fences", async () => {
    await Booking.init();
    await Booking.collection.createIndex({ "voidedRequest.at": 1 }, { expireAfterSeconds: 60 }).catch(() => undefined);
    await Booking.syncIndexes();
    expect((await Booking.collection.indexes()).filter((i) => i.expireAfterSeconds !== undefined)).toEqual([]);
  });
});
