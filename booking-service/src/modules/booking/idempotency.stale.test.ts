/*
 * Stale-worker safety of keyed bookings. Worker A starts a request and then stalls (a long pause) past its lease. Worker B
 * takes the request over and finishes it, one way or the other. Worker A then wakes up and carries on with what it was doing.
 * Nothing A does after B took over may change money, ownership, the request's final state or the booking.
 *
 * A "pause" is a real pause: A's HTTP request is held at one step by a gate, B's request runs to the end, then the gate opens.
 * Throwaway MongoDB only.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_idempotency_stale_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("./models/booking.model");
const { BookingRequest } = await import("./models/bookingRequest.model");
const { BookingRepository } = await import("./repositories/booking.repository");
const { BookingRequestRepository } = await import("./repositories/bookingRequest.repository");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { NotificationOutbox: Notification } = await import("../notification/notificationOutbox.model");
const { Types } = await import("mongoose");
const { BookingService } = await import("./services/booking.service");

const HOUR = 3_600_000;
const IST = 330 * 60_000;
const istHour = (days: number, hour: number) => {
  const d = new Date(Date.now() + IST + days * 24 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - IST).toISOString();
};
const FEE = 3000;
const START = 50_000;
const KEY = (n: string) => `stale-test-key-${n}-0000000000`;

let testStart = new Date();
let codes = 1300;
let stationId: string;
let ownerId: string;
let ownerAgent: Agent;

async function driver(topupRupees = 500) {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-ST-${++codes}`, batteryKwh: 40, connectorType: "CCS2" });
  if (topupRupees > 0) await agent.post("/wallet/topup").send({ amountRupees: topupRupees }).expect(200);
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type D = Awaited<ReturnType<typeof driver>>;
const body = (d: D, startsAt: string, key: string) => ({ socCurrent: 20, socTarget: 80, stationId, carId: d.carId, startsAt, chargerIndex: 0, clientRequestId: key });
const balance = async (agent: Agent) => (await agent.get("/wallet")).body.data.balancePaise as number;

/** Everything that can be wrong after a scenario, in one place. */
async function snapshot(d: D, key: string) {
  const [balancePaise, bookingRows, holding, debits, refunds, claim, notices] = await Promise.all([
    balance(d.agent),
    Booking.countDocuments({ userId: d.id }),
    Booking.countDocuments({ userId: d.id, holdsSlot: true }),
    WalletTransaction.countDocuments({ userId: d.id, type: "booking" }),
    WalletTransaction.countDocuments({ userId: d.id, type: "refund" }),
    BookingRequest.findOne({ userId: d.id, clientRequestId: key }).lean(),
    Notification.countDocuments({ userId: ownerId, title: /booking/i, createdAt: { $gte: testStart } }),
  ]);
  return { balancePaise, bookingRows, holding, debits, refunds, claimState: claim?.state, gen: (claim as { gen?: number } | null)?.gen, notices };
}
const expireLease = (id: string) => BookingRequest.updateMany({ userId: id, state: "processing" }, { leaseUntil: new Date(Date.now() - 1000) });

/** Holds the next call of `proto[method]` at its start until `open()`; `reached` resolves when it gets there. */
function pauseNext<T extends object>(proto: T, method: keyof T & string) {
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

/** A starts, stalls at `method`, its lease runs out; `between` runs (B, usually); then A wakes. Returns A's answer. */
async function stallThen<T extends object>(d: D, req: object, proto: T, method: keyof T & string, between: () => Promise<void>) {
  const pause = pauseNext(proto, method);
  const a = d.agent
    .post("/bookings")
    .send(req)
    .then((r) => r);
  await pause.arrived;
  await expireLease(d.id);
  await between();
  pause.open();
  return await a;
}

beforeAll(async () => {
  const ownerAccount = await createAccount({ role: "owner" });
  ownerId = ownerAccount.id;
  ownerAgent = await signIn(ownerAccount);
  const s = await Station.create({
    code: `EVS-${String(++codes).padStart(6, "0")}`,
    ownerId,
    name: "Stale Hub",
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
beforeEach(() => {
  testStart = new Date();
});
afterEach(() => vi.restoreAllMocks());

describe("worker B finishes the booking while worker A is stalled", () => {
  const converged = async (d: D, key: string, a: { status: number; body: any }, b: { status: number; body: any }) => {
    expect([201, 200]).toContain(b.status);
    // A is told it is a replay of the same booking, or told to try again: never a refusal, never a second booking.
    expect([200, 409]).toContain(a.status);
    if (a.status === 200) expect(a.body.data.booking.id).toBe(b.body.data.booking.id);
    if (a.status === 409) expect(a.body.code).toBe("REQUEST_IN_PROGRESS");
    const s = await snapshot(d, key);
    expect(s).toMatchObject({ balancePaise: START - FEE, bookingRows: 1, holding: 1, debits: 1, refunds: 0, claimState: "done" });
    return s;
  };

  it("A stalled before taking the fee: A cannot take it a second time", async () => {
    const d = await driver();
    const key = KEY("p1");
    const req = body(d, istHour(3, 9), key);
    let b: any;
    const a = await stallThen(d, req, WalletService.prototype, "payForRequest", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    const s = await converged(d, key, a, b);
    expect(s.notices).toBe(1);
  });

  it("A stalled after taking the fee, before saving: A cannot save a second booking or double-settle", async () => {
    const d = await driver();
    const key = KEY("p2");
    const req = body(d, istHour(3, 10), key);
    let b: any;
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    const s = await converged(d, key, a, b);
    expect(s.notices).toBe(1);
  });

  it("A stalled after saving the booking, before settling the fee: the booking and the fee stay as B's replay saw them", async () => {
    const d = await driver();
    const key = KEY("p3");
    const req = body(d, istHour(3, 11), key);
    let b: any;
    const a = await stallThen(d, req, WalletService.prototype, "settleRequest", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.booking.id).toBe(a.body.data.booking.id);
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START - FEE, bookingRows: 1, holding: 1, debits: 1, refunds: 0, claimState: "done", notices: 1 });
  });

  it("A stalled before giving the fee back (it had failed on a taken slot): it cannot release B's fee, and does not report a refusal", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 12);
    const takerBooking = await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY("p4-taker")))
      .expect(201);
    const key = KEY("p4");
    const req = body(d, at, key);
    let b: any;
    const a = await stallThen(d, req, WalletService.prototype, "refundForRequest", async () => {
      await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200); // the slot frees up
      b = await d.agent.post("/bookings").send(req);
    });
    expect(a.status).toBe(409);
    expect(a.body.code).toBe("REQUEST_IN_PROGRESS"); // not SLOT_TAKEN: that was true once, and is not the outcome
    expect(b.status).toBe(201);
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START - FEE, bookingRows: 1, holding: 1, debits: 1, refunds: 0, claimState: "done" });
  });

  it("A stalled before marking the request done: B's answer stands and A's late finish changes nothing it should not", async () => {
    const d = await driver();
    const key = KEY("p5");
    const req = body(d, istHour(3, 13), key);
    let b: any;
    const a = await stallThen(d, req, BookingRequestRepository.prototype, "complete", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START - FEE, bookingRows: 1, holding: 1, debits: 1, refunds: 0, claimState: "done" });
  });
});

describe("worker B refuses the request for good while worker A is stalled", () => {
  it("A stalled after taking the fee, B refuses (slot taken) and refunds, the slot frees up, A wakes: A cannot save a booking", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 14);
    const takerBooking = await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY("r1-taker")))
      .expect(201);
    const key = KEY("r1");
    const req = body(d, at, key);
    let b: any;
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      b = await d.agent.post("/bookings").send(req);
      await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200); // the slot is free again
    });
    expect(b.status).toBe(409);
    expect(b.body.code).toBe("SLOT_TAKEN");
    expect(a.status).toBe(409); // told to try again, never a booking
    expect(a.body.code).toBe("REQUEST_IN_PROGRESS");
    // B's answer is the final outcome: nothing is booked, the fee is back, and A left no live booking behind.
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START, holding: 0, debits: 1, refunds: 1, claimState: "failed", notices: 2 }); // the other driver's booking and its cancellation; nothing from A or B
    const left = await Booking.find({ userId: d.id }).lean();
    expect(left.every((x) => x.status === "cancelled" && x.holdsSlot === false)).toBe(true);
  });

  it("A stalled before taking the fee, B refuses and refunds, A wakes: A cannot take the fee again", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(3, 15);
    await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY("r2-taker")))
      .expect(201);
    const key = KEY("r2");
    const req = body(d, at, key);
    let b: any;
    const a = await stallThen(d, req, WalletService.prototype, "payForRequest", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    expect(b.status).toBe(409);
    expect(b.body.code).toBe("SLOT_TAKEN");
    expect([409]).toContain(a.status);
    expect(a.body.code).toBe("REQUEST_IN_PROGRESS");
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START, bookingRows: 0, debits: 1, refunds: 1, claimState: "failed" });
  });
});

describe("many requests take over at once", () => {
  it("one takes over, one fee, one booking; the lease generation moves forward exactly once", async () => {
    const d = await driver();
    const key = KEY("takeover");
    const req = body(d, istHour(3, 16), key);
    // A crashed worker: fee held, claim open, no booking.
    vi.spyOn(BookingRepository.prototype, "create").mockRejectedValueOnce(new Error("simulated crash"));
    vi.spyOn(WalletService.prototype, "refundForRequest").mockRejectedValueOnce(new Error("died in cleanup"));
    vi.spyOn(BookingRequestRepository.prototype, "abandon").mockResolvedValue(false as never);
    expect((await d.agent.post("/bookings").send(req)).status).toBe(500);
    vi.restoreAllMocks();
    const before = await snapshot(d, key);
    await expireLease(d.id);

    const results = await Promise.all(Array.from({ length: 12 }, () => d.agent.post("/bookings").send(req)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    const after = await snapshot(d, key);
    expect(after).toMatchObject({ balancePaise: START - FEE, bookingRows: 1, debits: 1, refunds: 0, claimState: "done" });
    expect((after.gen ?? 0) - (before.gen ?? 0)).toBe(1);
  });
});

describe("stale operations are rejected where they are made", () => {
  it("a stale generation cannot complete, fail or abandon a request, and a newer one can", async () => {
    const d = await driver(0);
    const repo = new BookingRequestRepository();
    const claim = (id = new Types.ObjectId()) => repo.claim(d.id, KEY("fence-claim"), "h".repeat(64), id, new Date(), 60_000);
    const first = await claim();
    expect(first.kind).toBe("owned");
    await expireLease(d.id);
    const second = await claim();
    expect(second.kind).toBe("owned");
    const a = first as Extract<typeof first, { kind: "owned" }>;
    const b = second as Extract<typeof second, { kind: "owned" }>;
    expect(b.gen).toBeGreaterThan(a.gen);

    expect(await repo.complete(d.id, KEY("fence-claim"), a.gen)).toBe(false);
    expect(await repo.fail(d.id, KEY("fence-claim"), a.gen)).toBe(false);
    expect(await repo.abandon(d.id, KEY("fence-claim"), a.gen, new Date(0))).toBe(false);
    let row = await BookingRequest.findOne({ userId: d.id }).lean();
    expect([row?.state, (row as { gen?: number } | null)?.gen]).toEqual(["processing", b.gen]);
    expect(row!.leaseUntil.getTime()).toBeGreaterThan(Date.now()); // not shortened by the stale abandon

    expect(await repo.complete(d.id, KEY("fence-claim"), b.gen)).toBe(true);
    row = await BookingRequest.findOne({ userId: d.id }).lean();
    expect(row?.state).toBe("done");
    // Once done, nothing reopens it, whatever its generation.
    expect(await repo.fail(d.id, KEY("fence-claim"), b.gen)).toBe(false);
  });

  it("a stale generation cannot take, release or settle the fee; a failed request restarts with a newer generation only", async () => {
    const d = await driver(0);
    const repo = new WalletRepository();
    await repo.credit(d.id, 10_000);
    const key = KEY("fence-wallet");
    expect((await repo.holdForRequest(d.id, FEE, key, 5)).status).toBe("held");
    // Older generation: fenced, takes nothing, releases nothing, settles nothing.
    expect((await repo.holdForRequest(d.id, FEE, key, 4)).status).toBe("fenced");
    expect(await repo.releaseForRequest(d.id, FEE, key, 4)).toBeNull();
    expect(await repo.settleRequest(d.id, key, 4)).toBe(false);
    expect(await repo.balanceOf(d.id)).toBe(10_000 - FEE);
    // A newer generation adopts the held fee without taking it again; then the older one is fenced out of everything.
    expect((await repo.holdForRequest(d.id, FEE, key, 6)).status).toBe("already_held");
    expect(await repo.releaseForRequest(d.id, FEE, key, 5)).toBeNull();
    expect(await repo.settleRequest(d.id, key, 5)).toBe(false);
    expect(await repo.balanceOf(d.id)).toBe(10_000 - FEE);
    // The current one gives it back once; after that the same generation cannot take it again, an older one cannot either.
    expect(await repo.releaseForRequest(d.id, FEE, key, 6)).not.toBeNull();
    expect(await repo.releaseForRequest(d.id, FEE, key, 6)).toBeNull();
    expect((await repo.holdForRequest(d.id, FEE, key, 6)).status).toBe("fenced");
    expect((await repo.holdForRequest(d.id, FEE, key, 5)).status).toBe("fenced");
    expect(await repo.balanceOf(d.id)).toBe(10_000);
    // A newer generation may take it again (a new attempt), and once it is settled nothing takes it a second time.
    expect((await repo.holdForRequest(d.id, FEE, key, 7)).status).toBe("held");
    expect(await repo.settleRequest(d.id, key, 7)).toBe(true);
    expect((await repo.holdForRequest(d.id, FEE, key, 8)).status).toBe("settled");
    expect((await repo.holdForRequest(d.id, FEE, key, 7)).status).toBe("settled");
    expect(await repo.releaseForRequest(d.id, FEE, key, 8)).toBeNull();
    expect(await repo.balanceOf(d.id)).toBe(10_000 - FEE);
    const wallet = await Wallet.findOne({ userId: d.id }).select("+requestHolds").lean();
    expect((wallet as { requestHolds?: { key: string; gen: number; state: string }[] }).requestHolds).toEqual([{ key, gen: 7, state: "settled", cycle: 1 }]);
  });
});

/** The wallet's record for a key, whoever wrote it. */
const holdOf = async (id: string, key: string) => ((await Wallet.findOne({ userId: id }).select("+requestHolds").lean())?.requestHolds ?? []).find((h) => h.key === key);
const liveFor = (id: string) => Booking.find({ userId: id, holdsSlot: true }).lean();

/**
 * A server from before refusals fenced the booking id gives the fee back without stopping the stalled insert, so it can still
 * leave a live booking behind (an orphan) beside this one, on the same database. This makes B's refusal behave like that.
 */
const unfencedRefusals = () => vi.spyOn(BookingRepository.prototype, "fenceId").mockResolvedValue("fenced");

describe("booking insert race: A saves its booking after B's decision", () => {
  /** A stalls just before its insert. B refuses for good (slot taken), the slot frees, A inserts. */
  async function insertAfterRefusal(key: string, hour: number, between?: () => Promise<void>) {
    const taker = await driver();
    const d = await driver();
    const at = istHour(4, hour);
    const takerBooking = await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY(`${key}-taker`)))
      .expect(201);
    const req = body(d, at, KEY(key));
    let b: any;
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      b = await d.agent.post("/bookings").send(req);
      await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200);
      await between?.();
    });
    return { d, req, a, b, key: KEY(key) };
  }

  it("A: A cannot save its booking at all once B has refused and given the fee back", async () => {
    const { d, req, a, b, key } = await insertAfterRefusal("ins-a0", 8);
    expect([b.status, b.body.code]).toEqual([409, "SLOT_TAKEN"]);
    expect([a.status, a.body.code]).toEqual([409, "REQUEST_IN_PROGRESS"]);
    expect(await Booking.find({ userId: d.id }).lean()).toEqual([]);
    expect(await balance(d.agent)).toBe(START);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await snapshot(d, key)).toMatchObject({ debits: 1, refunds: 1, claimState: "failed" });
    expect((await d.agent.post("/bookings").send(req)).status).toBe(201); // the key is reusable
    expect(await balance(d.agent)).toBe(START - FEE);
  });

  it("A, after an older server's refusal: A's booking is voided at once; fee, hold, request, owner, list and key reuse are all right", async () => {
    unfencedRefusals();
    const { d, req, a, b, key } = await insertAfterRefusal("ins-a", 9);
    expect(b.status).toBe(409);
    expect(b.body.code).toBe("SLOT_TAKEN");
    expect(a.status).toBe(409);
    expect(a.body.code).toBe("REQUEST_IN_PROGRESS");

    // Booking document: A's insert happened, then was voided in one update: cancelled, refunded, slot freed, key removed.
    const rows = await Booking.find({ userId: d.id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "cancelled", holdsSlot: false, paymentStatus: "refunded", refundedPaise: FEE });
    expect(rows[0]!.clientRequestId).toBeUndefined();
    expect(await liveFor(d.id)).toHaveLength(0);
    // Wallet and request.
    expect(await balance(d.agent)).toBe(START);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await snapshot(d, key)).toMatchObject({ debits: 1, refunds: 1, claimState: "failed" });
    // Driver list: nothing active; the voided one shows as cancelled only.
    const list = await d.agent.get("/bookings").expect(200);
    const mine = (list.body.data.bookings ?? list.body.data.items ?? list.body.data) as { status: string }[];
    expect(mine.filter((x) => x.status === "pending" || x.status === "confirmed")).toHaveLength(0);
    // The key is reusable: a fresh attempt takes one fee and makes one live booking.
    const again = await d.agent.post("/bookings").send(req);
    expect(again.status).toBe(201);
    expect(await balance(d.agent)).toBe(START - FEE);
    expect(await liveFor(d.id)).toHaveLength(1);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "settled" });
    expect(await d.agent.post("/bookings").send(req)).toMatchObject({ status: 200 }); // and replays
    expect(await snapshot(d, key)).toMatchObject({ debits: 2, refunds: 1, claimState: "done" });
  });

  it("B: A cannot create another booking or undo B's success", async () => {
    const d = await driver();
    const key = KEY("ins-b");
    const req = body(d, istHour(4, 11), key);
    let b: any;
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    expect(b.status).toBe(201);
    expect([200, 409]).toContain(a.status);
    if (a.status === 200) expect(a.body.data.booking.id).toBe(b.body.data.booking.id);
    const rows = await Booking.find({ userId: d.id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", holdsSlot: true, clientRequestId: key });
    expect(rows[0]!._id.toString()).toBe(b.body.data.booking.id);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "settled" });
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START - FEE, debits: 1, refunds: 0, claimState: "done", notices: 1 });
  });

  it("C: if A's clean-up fails too, the orphan is voided by the next request with the key, and nobody is refunded twice", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(4, 12);
    const takerBooking = await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY("ins-c-taker")))
      .expect(201);
    const key = KEY("ins-c");
    const req = body(d, at, key);
    unfencedRefusals();
    vi.spyOn(BookingRepository.prototype, "voidUnfunded").mockRejectedValue(new Error("db down during compensation"));
    let b: any;
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      b = await d.agent.post("/bookings").send(req);
      await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200);
    });
    expect(b.body.code).toBe("SLOT_TAKEN");
    expect(a.status).toBe(500);
    // The risky state, stated plainly: a live booking exists, its fee was given back.
    const orphans = await liveFor(d.id);
    expect(orphans).toHaveLength(1);
    expect(await balance(d.agent)).toBe(START);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    vi.restoreAllMocks();

    // The next request with the key voids it (refunded flag set, so a reject or expiry cannot refund it again) and then books afresh.
    const retry = await d.agent.post("/bookings").send(req);
    expect(retry.status).toBe(201);
    expect(retry.body.data.booking.id).not.toBe(String(orphans[0]!._id));
    const old = await Booking.findById(orphans[0]!._id).lean();
    expect(old).toMatchObject({ status: "cancelled", holdsSlot: false, paymentStatus: "refunded" });
    expect(await liveFor(d.id)).toHaveLength(1);
    expect(await balance(d.agent)).toBe(START - FEE);
    expect(await snapshot(d, key)).toMatchObject({ debits: 2, refunds: 1, claimState: "done" });
  });

  it("C: a refusal never leaves the key unusable: the voided booking is not replayed", async () => {
    const { d, req, key } = await insertAfterRefusal("ins-c2", 13);
    expect(await liveFor(d.id)).toHaveLength(0);
    const replay = await d.agent.post("/bookings").send(req);
    expect(replay.status).toBe(201); // not a 200 replay of the cancelled one
    expect(replay.body.data.replayed).toBeFalsy();
    expect(await holdOf(d.id, key)).toMatchObject({ state: "settled" });
  });

  it("A, stalled at its last look before the insert, finds the fee already given back and never saves a booking", async () => {
    const taker = await driver();
    const d = await driver();
    const at = istHour(4, 14);
    await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY("ins-look-taker")))
      .expect(201);
    const key = KEY("ins-look");
    const req = body(d, at, key);
    const spy = vi.spyOn(BookingRepository.prototype, "create");
    let b: any;
    const a = await stallThen(d, req, WalletService.prototype, "requestHoldState", async () => {
      b = await d.agent.post("/bookings").send(req);
    });
    expect(b.body.code).toBe("SLOT_TAKEN");
    expect(a.status).toBe(409);
    expect(await Booking.countDocuments({ userId: d.id })).toBe(0); // A's insert never ran
    expect(spy).toHaveBeenCalledTimes(1); // B's attempt only
    expect(await snapshot(d, key)).toMatchObject({ balancePaise: START, claimState: "failed", refunds: 1 });
  });

  it("B refuses (station no longer bookable) after A's booking was saved: B does not give the fee back or mark the request failed", async () => {
    const d = await driver();
    const key = KEY("ins-guard");
    const req = body(d, istHour(4, 15), key);
    const s2 = await Station.create({
      code: `EVS-${String(++codes).padStart(6, "0")}`,
      ownerId,
      name: "Guard Hub",
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    });
    const r2 = { ...req, stationId: s2.id };
    const holdA = pauseNext(BookingRepository.prototype, "create"); // A stalls before its insert
    const a = d.agent
      .post("/bookings")
      .send(r2)
      .then((r) => r);
    await holdA.arrived;
    await expireLease(d.id);
    const holdB = pauseNext(BookingService.prototype as never, "prepare" as never); // B stalls before validating
    const b = d.agent
      .post("/bookings")
      .send(r2)
      .then((r) => r);
    await holdB.arrived;
    holdA.open();
    expect((await a).status).toBe(201); // A's booking is saved and holds the fee
    await Station.updateOne({ _id: s2._id }, { blocked: true });
    holdB.open();
    const br = await b;
    expect(br.status).toBe(409);
    expect(br.body.code).toBe("REQUEST_IN_PROGRESS"); // not a 404 refusal of a booking that exists
    expect(await balance(d.agent)).toBe(START - FEE);
    expect(await liveFor(d.id)).toHaveLength(1);
    expect((await snapshot(d, key)).claimState).not.toBe("failed");
    expect(await holdOf(d.id, key)).not.toMatchObject({ state: "released" });
    expect((await d.agent.post("/bookings").send(r2)).status).toBe(200); // the retry replays it
  });
});

describe("orphan booking lifecycle: reject, expiry, cancel and cleanup never refund a fee that was already given back", () => {
  /** A real orphan: A saves its booking after an older server refused and gave the fee back, and A's own clean-up fails every time. */
  async function makeOrphan(tag: string, hour: number) {
    const taker = await driver();
    const d = await driver();
    const at = istHour(5, hour);
    const takerBooking = await taker.agent
      .post("/bookings")
      .send(body(taker, at, KEY(`${tag}-taker`)))
      .expect(201);
    const key = KEY(tag);
    const req = body(d, at, key);
    const broken = vi.spyOn(BookingRepository.prototype, "voidUnfunded").mockRejectedValue(new Error("db down during compensation"));
    const old = unfencedRefusals();
    const a = await stallThen(d, req, BookingRepository.prototype, "create", async () => {
      const b = await d.agent.post("/bookings").send(req);
      expect(b.body.code).toBe("SLOT_TAKEN");
      await taker.agent.patch(`/bookings/${takerBooking.body.data.booking.id}/cancel`).send({}).expect(200);
    });
    expect(a.status).toBe(500);
    broken.mockRestore();
    old.mockRestore();
    const [orphan] = await liveFor(d.id);
    expect(orphan).toBeDefined();
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await balance(d.agent)).toBe(START);
    return { d, key, req, orphanId: String(orphan!._id), at };
  }
  /** A normal booking: fee taken, booking saved, hold settled. */
  async function normal(tag: string, hour: number) {
    const d = await driver();
    const key = KEY(tag);
    const res = await d.agent
      .post("/bookings")
      .send(body(d, istHour(6, hour), key))
      .expect(201);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "settled" });
    return { d, key, id: res.body.data.booking.id as string };
  }
  const reject = (id: string) => ownerAgent.patch(`/owner/bookings/${id}/reject`).send({ reason: "Charger is out of service" });
  const pastSlot = (id: string) => Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 1800_000) });
  const driverNotices = (id: string, title: RegExp) => Notification.countDocuments({ userId: id, title });
  const refundLines = (id: string) => WalletTransaction.countDocuments({ userId: id, type: "refund" });
  /** Every guarantee that must hold for a voided orphan. */
  async function expectVoided(d: D, key: string, orphanId: string) {
    const row = await Booking.findById(orphanId).lean();
    expect(row).toMatchObject({ status: "cancelled", holdsSlot: false, paymentStatus: "refunded" });
    expect(row!.clientRequestId).toBeUndefined();
    expect(await liveFor(d.id)).toHaveLength(0);
    expect(await balance(d.agent)).toBe(START); // credited once (when the request was refused), never again
    expect(await refundLines(d.id)).toBe(1);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await driverNotices(d.id, /rejected|not confirmed/i)).toBe(0); // nothing implies a paid booking was turned down
  }

  it("owner rejects an orphan: nothing is refunded again, the orphan is voided, the owner is told it is no longer pending", async () => {
    const { d, key, orphanId } = await makeOrphan("orph-rej", 9);
    const r = await reject(orphanId);
    expect(r.status).toBe(409);
    await expectVoided(d, key, orphanId);
    expect((await reject(orphanId)).status).toBe(409); // repeating changes nothing
    await expectVoided(d, key, orphanId);
  });

  it("expiry processes an orphan: nothing is refunded again and no 'not confirmed' message is sent", async () => {
    const { d, key, orphanId } = await makeOrphan("orph-exp", 10);
    await pastSlot(orphanId);
    await d.agent.get("/bookings").expect(200); // reads run the expiry
    await d.agent.get("/bookings").expect(200);
    await expectVoided(d, key, orphanId);
  });

  it("the owner cannot confirm an orphan", async () => {
    const { d, key, orphanId } = await makeOrphan("orph-conf", 11);
    const r = await ownerAgent.patch(`/owner/bookings/${orphanId}/confirm`).send({});
    expect(r.status).toBe(409);
    await expectVoided(d, key, orphanId);
  });

  it("the driver cancelling an orphan gets nothing more back", async () => {
    const { d, key, orphanId } = await makeOrphan("orph-cancel", 12);
    const r = await d.agent.patch(`/bookings/${orphanId}/cancel`).send({});
    expect(r.status).toBe(409);
    await expectVoided(d, key, orphanId);
  });

  it("owner rejection, expiry and orphan cleanup all at once: one terminal transition, one credit in total", async () => {
    const { d, key, req, orphanId } = await makeOrphan("orph-race", 13);
    await pastSlot(orphanId);
    const results = await Promise.all([reject(orphanId), reject(orphanId), d.agent.get("/bookings"), ownerAgent.get("/owner/bookings"), d.agent.post("/bookings").send(req)]);
    expect(results.every((r) => r.status < 500)).toBe(true);
    const row = await Booking.findById(orphanId).lean();
    expect(row).toMatchObject({ status: "cancelled", holdsSlot: false });
    expect(await refundLines(d.id)).toBeLessThanOrEqual(1 + 0); // the original credit only
    expect(await holdOf(d.id, key)).toMatchObject({ state: expect.stringMatching(/released|settled/) });
    // Money: either the retry made a fresh booking (one more fee) or not; never a refund beyond the fee actually taken.
    const bal = await balance(d.agent);
    const live = await liveFor(d.id);
    expect(bal).toBe(START - live.length * FEE);
    expect(live.length).toBeLessThanOrEqual(1);
  });

  it("orphan cleanup racing owner rejection (many rounds) never credits twice", async () => {
    for (let round = 0; round < 3; round++) {
      const { d, orphanId, req } = await makeOrphan(`orph-r${round}`, 14 + round);
      await Promise.all([reject(orphanId), d.agent.post("/bookings").send(req), reject(orphanId)]);
      const live = await liveFor(d.id);
      expect(await balance(d.agent)).toBe(START - live.length * FEE);
      expect(live.length).toBeLessThanOrEqual(1);
    }
  });

  it("the slot is free after cleanup, and the driver can reuse the original key", async () => {
    const { d, key, req, orphanId, at } = await makeOrphan("orph-reuse", 17);
    await reject(orphanId);
    await expectVoided(d, key, orphanId);
    // The slot: another driver can take it.
    const other = await driver();
    await other.agent
      .post("/bookings")
      .send(body(other, at, KEY("orph-reuse-other")))
      .expect(201);
    await other.agent
      .patch(`/bookings/${(await Booking.findOne({ userId: other.id }))!.id}/cancel`)
      .send({})
      .expect(200);
    // The key: a fresh booking, one fee, replays afterwards.
    const again = await d.agent.post("/bookings").send(req);
    expect(again.status).toBe(201);
    expect(again.body.data.booking.id).not.toBe(orphanId);
    expect(await balance(d.agent)).toBe(START - FEE);
    expect((await d.agent.post("/bookings").send(req)).status).toBe(200);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "settled" });
  });

  it("a normal settled booking is still refunded once when the owner rejects it, and the driver is told", async () => {
    const { d, key, id } = await normal("norm-rej", 9);
    expect((await reject(id)).status).toBe(200);
    expect(await balance(d.agent)).toBe(START);
    expect(await refundLines(d.id)).toBe(1);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await Booking.findById(id).lean()).toMatchObject({ status: "rejected", holdsSlot: false, paymentStatus: "refunded" });
    expect(await driverNotices(d.id, /rejected/i)).toBe(1);
    expect((await reject(id)).status).toBe(409); // repeating: no second refund
    expect(await balance(d.agent)).toBe(START);
    expect(await refundLines(d.id)).toBe(1);
  });

  it("a normal settled booking is still refunded once when it expires, and the driver is told", async () => {
    const { d, key, id } = await normal("norm-exp", 10);
    await pastSlot(id);
    await d.agent.get("/bookings").expect(200);
    await d.agent.get("/bookings").expect(200);
    expect(await balance(d.agent)).toBe(START);
    expect(await refundLines(d.id)).toBe(1);
    expect(await holdOf(d.id, key)).toMatchObject({ state: "released" });
    expect(await Booking.findById(id).lean()).toMatchObject({ status: "rejected", holdsSlot: false });
    expect(await driverNotices(d.id, /not confirmed/i)).toBe(1);
  });

  it("a normal booking: rejection racing expiry and a driver cancel refunds exactly once", async () => {
    const { d, id } = await normal("norm-race", 11);
    await pastSlot(id);
    await Promise.all([reject(id), reject(id), d.agent.get("/bookings"), d.agent.patch(`/bookings/${id}/cancel`).send({})]);
    expect(await balance(d.agent)).toBe(START);
    expect(await refundLines(d.id)).toBe(1);
  });

  it("a request worker refusing and an owner rejection racing for the same fee: the fee returns once", async () => {
    // Direct: the entry flips to released once, whoever is first.
    const d = await driver(0);
    const repo = new WalletRepository();
    await repo.credit(d.id, 10_000);
    const key = KEY("fee-flip");
    expect((await repo.holdForRequest(d.id, FEE, key, 1)).status).toBe("held");
    const flips = await Promise.all([
      repo.releaseForRequest(d.id, FEE, key, 1),
      repo.releaseForBooking(d.id, FEE, key, 0),
      repo.releaseForBooking(d.id, FEE, key, 0),
      repo.releaseForRequest(d.id, FEE, key, 2),
    ]);
    expect(flips.filter(Boolean)).toHaveLength(1);
    expect(await repo.balanceOf(d.id)).toBe(10_000);
  });
});
