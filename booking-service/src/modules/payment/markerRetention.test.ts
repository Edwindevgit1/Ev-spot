/*
 * A settled wallet marker is dropped 30 days later. A worker that stalled before its write, and wakes after that, must not
 * take the driver's money or credit anyone a second time. The pruning is the real one (a later write to the same wallet,
 * dated past the retention), and each stall is held until the others have finished, so every interleaving happens every time.
 */
import type { IStationSource } from "../../interfaces/core/sources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_marker_retention_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { EnergyPaymentService } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");
const { StuckPaymentService } = await import("./stuckPayment.service");
const { StationRepository } = await import("../../../../server/src/modules/station/repositories/station.repository.js");
const { MARKER_RETENTION_MS, PAYMENT_LEASE_MS } = await import("./energyPayment.constants");
const { bookingService } = await import("../../test/dependencies");
const { Booking } = await import("../booking/models/booking.model");
const { PAYMENT_STEPS, PAYOUT_STEPS } = await import("./energyPayment.service");
type SessionKind = import("./energyPayment.service").SessionKind;
type PaymentStep = import("./energyPayment.service").PaymentStep;

const KWH = 10;
const DUE = KWH * 1200;
const FEE = 3000;
const SOC = { socCurrent: 20, socTarget: 80 };
const KINDS: SessionKind[] = ["booking", "walk_in"];
const LATER = PAYMENT_LEASE_MS + 60_000;
const PAST_RETENTION = MARKER_RETENTION_MS + 24 * 60 * 60 * 1000;

const notify = vi.fn().mockResolvedValue(undefined);
function engine(options: { later?: number; afterStep?: (step: PaymentStep) => Promise<void> } = {}) {
  return new EnergyPaymentService([bookingAdapter, walkInAdapter], new WalletService(new WalletRepository(), true), new CommissionService(new SubscriptionRepository()), notify, {
    ...(options.later ? { now: () => new Date(Date.now() + options.later!) } : {}),
    ...(options.afterStep ? { afterStep: options.afterStep } : {}),
  });
}

/** Holds a worker at one step until `open()`; `arrived` resolves when it gets there. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  let reached!: () => void;
  const arrived = new Promise<void>((r) => (reached = r));
  let used = false;
  return {
    arrived,
    open,
    async wait() {
      if (used) return;
      used = true;
      reached();
      await opened;
    },
  };
}
const stalledAt = (step: PaymentStep) => {
  const g = gate();
  return { ...g, engine: engine({ afterStep: async (s) => void (s === step && (await g.wait())) }) };
};
/** Holds the next energy credit at its start, before it reaches the database. */
function pauseNextCredit() {
  const g = gate();
  const original = WalletRepository.prototype.creditEnergyOnce;
  vi.spyOn(WalletRepository.prototype, "creditEnergyOnce").mockImplementationOnce(async function (this: InstanceType<typeof WalletRepository>, ...args) {
    await g.wait();
    return await original.apply(this, args);
  });
  return g;
}

const balance = async (userId: string) => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;
const markers = async (userId: string) => ((await Wallet.findOne({ userId }).select("+energyMarkers").lean())?.energyMarkers ?? []).map((m) => m.key);
const linesOf = async (userId: string, type: "booking" | "earning" | "refund") => WalletTransaction.countDocuments({ userId, type });

let extra = 0;
/**
 * The wallet's next energy write, 31 days on: it is what drops old settled markers. Returns what it moved (1 paisa), so
 * balances can still be checked exactly.
 */
async function prune(userId: string): Promise<number> {
  const later = new Date(Date.now() + PAST_RETENTION);
  const res = await new WalletRepository().creditEnergyOnce(userId, 1, `energy:later-${++extra}#earn`, later);
  expect(res.status).toBe("credited");
  return 1;
}

let counter = 0;
async function party() {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${8000 + n}`,
    ownerId: owner.id,
    name: `Marker Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: 1200,
  });
  const { account: driver, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-MR-${3000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  return { ownerId: owner.id, ownerAgent: ownerAgent as Agent, driverId: driver.id, agent: agent as Agent, carId: car.body.data.car.id as string, stationId: station.id as string };
}
type Party = Awaited<ReturnType<typeof party>>;
const slot = () => {
  const startsAt = new Date();
  startsAt.setUTCDate(startsAt.getUTCDate() + 2);
  startsAt.setUTCHours(4, 30, 0, 0);
  return startsAt.toISOString();
};
const bookSlot = async (p: Party) =>
  (
    await p.agent
      .post("/bookings")
      .send({ ...SOC, stationId: p.stationId, carId: p.carId, startsAt: slot(), chargerIndex: 0 })
      .expect(201)
  ).body.data.booking.id as string;
/** A session that has been charged and waits for its energy payment. */
async function awaiting(kind: SessionKind) {
  const p = await party();
  let id: string;
  if (kind === "booking") {
    id = await bookSlot(p);
    await p.ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await p.ownerAgent.patch(`/owner/bookings/${id}/start`).expect(200);
    await p.ownerAgent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: KWH }).expect(200);
  } else {
    id = (await p.agent.post("/walk-ins").send({ stationId: p.stationId, carId: p.carId })).body.data.walkIn.id as string;
    await p.ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await p.ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await p.ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: KWH }).expect(200);
  }
  const gross = DUE + (kind === "booking" ? FEE : 0);
  return { ...p, id, gross, driverBefore: await balance(p.driverId), ownerBefore: await balance(p.ownerId) };
}
type World = Awaited<ReturnType<typeof awaiting>>;

/** One debit, one owner credit, one line for each, whatever happened. `dust` is what the pruning writes added. */
async function paidOnce(w: World, dust: { driver?: number; owner?: number }) {
  expect(await balance(w.driverId)).toBe(w.driverBefore - DUE + (dust.driver ?? 0));
  expect(await balance(w.ownerId)).toBe(w.ownerBefore + w.gross + (dust.owner ?? 0));
  expect(await linesOf(w.ownerId, "earning")).toBe(1);
}
const settledAndDropped = async (userId: string, sessionId: string) => expect((await markers(userId)).filter((k) => k.includes(sessionId))).toEqual([]);

afterEach(() => vi.restoreAllMocks());

describe.each(KINDS)("%s: a worker that wakes after its marker was dropped", (kind) => {
  it("an attempt stalled before the debit, taken over by another, takes nothing", async () => {
    const w = await awaiting(kind);
    const a = stalledAt("claimed");
    const first = a.engine.pay(kind, w.driverId, w.id).catch((e: { statusCode?: number }) => e.statusCode);
    await a.arrived;
    await engine({ later: LATER }).pay(kind, w.driverId, w.id);
    const driver = await prune(w.driverId);
    await settledAndDropped(w.driverId, w.id);
    a.open();
    expect(await first).toBe(409);
    await paidOnce(w, { driver });
  });

  it("an attempt whose claim the sweep released, and the driver then paid, takes nothing", async () => {
    const w = await awaiting(kind);
    const a = stalledAt("claimed");
    const first = a.engine.pay(kind, w.driverId, w.id).catch((e: { statusCode?: number }) => e.statusCode);
    await a.arrived;
    expect(await engine({ later: LATER }).sweep()).toMatchObject({ released: 1 });
    await engine().pay(kind, w.driverId, w.id);
    const driver = await prune(w.driverId);
    a.open();
    expect(await first).toBe(409);
    await paidOnce(w, { driver });
  });

  it("a payout worker stalled before the credit, finished by the sweep, credits nothing", async () => {
    const w = await awaiting(kind);
    const a = stalledAt("payout_decided");
    const first = a.engine.pay(kind, w.driverId, w.id);
    await a.arrived;
    expect(await engine({ later: LATER }).sweep()).toMatchObject({ payouts: 1, failed: 0 });
    const owner = await prune(w.ownerId);
    await settledAndDropped(w.ownerId, w.id);
    a.open();
    await first;
    await paidOnce(w, { owner });
  });

  it("many stalled attempts and payouts at once still pay once", async () => {
    const w = await awaiting(kind);
    const attempts = [stalledAt("claimed"), stalledAt("claimed")];
    const running = [] as Promise<unknown>[];
    for (const [i, a] of attempts.entries()) {
      running.push(a.engine.pay(kind, w.driverId, w.id).catch(() => "refused"));
      await a.arrived;
      // The next one can only claim once this lease is over.
      if (i === 0) await (kind === "booking" ? bookingAdapter : walkInAdapter).model.updateOne({ _id: w.id }, { $set: { "payment.claimedAt": new Date(Date.now() - LATER) } });
    }
    await (kind === "booking" ? bookingAdapter : walkInAdapter).model.updateOne({ _id: w.id }, { $set: { "payment.claimedAt": new Date(Date.now() - LATER) } });
    await engine().pay(kind, w.driverId, w.id);
    const driver = await prune(w.driverId);
    const owner = await prune(w.ownerId);
    for (const a of attempts) a.open();
    await Promise.all(running);
    await Promise.all(Array.from({ length: 4 }, () => engine({ later: PAST_RETENTION }).sweep()));
    await paidOnce(w, { driver, owner });
  });
});

describe("a refund owed by a cancelled booking", () => {
  it("is not credited again by a worker that stalled before the credit", async () => {
    const p = await party();
    const id = await bookSlot(p);
    const before = await balance(p.driverId);
    const stall = pauseNextCredit();
    const cancel = p.agent
      .patch(`/bookings/${id}/cancel`)
      .send({})
      .then((r) => r);
    await stall.arrived;
    expect((await bookingService.reconcileOrphans()).refunded).toBe(1);
    const driver = await prune(p.driverId);
    await settledAndDropped(p.driverId, id);
    stall.open();
    expect((await cancel).status).toBe(200);
    expect(await balance(p.driverId)).toBe(before + FEE + driver);
    expect(await linesOf(p.driverId, "refund")).toBe(1);
  });
});

describe("after markers have been dropped", () => {
  it("a worker refused only because an unrelated old marker was dropped under it takes nothing, and the next try pays", async () => {
    const w = await awaiting("walk_in");
    const repo = new WalletRepository();
    // Another payment of this driver's, long unfinished, that is settled and dropped while the worker below is stalled.
    await repo.debitEnergyOnce(w.driverId, 100, "energy:old-unfinished", new Date(Date.now() - PAST_RETENTION));
    const a = stalledAt("claimed");
    const first = a.engine.pay("walk_in", w.driverId, w.id).catch((e: { statusCode?: number }) => e.statusCode);
    await a.arrived;
    await repo.settleEnergyMarker(w.driverId, "energy:old-unfinished");
    const driver = (await prune(w.driverId)) - 100;
    a.open();
    expect(await first).toBe(409);
    expect(await balance(w.driverId)).toBe(w.driverBefore + driver);
    expect(await engine({ later: LATER }).sweep()).toMatchObject({ released: 1, failed: 0 });
    await engine().pay("walk_in", w.driverId, w.id);
    await paidOnce(w, { driver });
  });

  it("a payout refused the same way stays owed and the next sweep credits it", async () => {
    const w = await awaiting("walk_in");
    const repo = new WalletRepository();
    await repo.creditEnergyOnce(w.ownerId, 100, "energy:old-unfinished#earn", new Date(Date.now() - PAST_RETENTION));
    const a = stalledAt("payout_decided");
    const first = a.engine.pay("walk_in", w.driverId, w.id);
    await a.arrived;
    await repo.settleEnergyMarker(w.ownerId, "energy:old-unfinished#earn");
    const owner = (await prune(w.ownerId)) + 100;
    a.open();
    await first;
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + owner);
    expect(await engine({ later: LATER }).sweep()).toMatchObject({ payouts: 1, failed: 0 });
    await paidOnce(w, { owner });
  });

  it("the same wallets are still paid from and credited as usual", async () => {
    const w = await awaiting("walk_in");
    await engine().pay("walk_in", w.driverId, w.id);
    let driver = await prune(w.driverId);
    let owner = await prune(w.ownerId);
    driver += await prune(w.driverId);
    owner += await prune(w.ownerId);
    await paidOnce(w, { driver, owner });
    // A second session between the same driver and owner.
    const id = (await w.agent.post("/walk-ins").send({ stationId: w.stationId, carId: w.carId })).body.data.walkIn.id as string;
    await w.ownerAgent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await w.ownerAgent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await w.ownerAgent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: KWH }).expect(200);
    await engine().pay("walk_in", w.driverId, id);
    expect(await balance(w.driverId)).toBe(w.driverBefore - 2 * DUE + driver);
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + 2 * DUE + owner);
  });

  it("a marker settled before this change is still dropped, one write later", async () => {
    const w = await awaiting("walk_in");
    await engine().pay("walk_in", w.driverId, w.id);
    // As an earlier build left it: settled, with no order number.
    await Wallet.collection.updateOne({ "energyMarkers.key": `energy:${w.id}` }, { $unset: { "energyMarkers.$.settledSeq": "" } });
    await prune(w.driverId);
    await prune(w.driverId);
    await settledAndDropped(w.driverId, w.id);
  });
});

describe.each(KINDS)("%s: workers that start only after the markers are gone", (kind) => {
  it("payments, payout workers and sweeps, many at once and after a restart, move nothing", async () => {
    const w = await awaiting(kind);
    await engine().pay(kind, w.driverId, w.id);
    let driver = await prune(w.driverId);
    let owner = await prune(w.ownerId);
    await settledAndDropped(w.driverId, w.id);
    await settledAndDropped(w.ownerId, w.id);
    const late = engine({ later: PAST_RETENTION });
    const results = await Promise.all([
      ...Array.from({ length: 3 }, () => late.pay(kind, w.driverId, w.id).catch((e: { statusCode?: number }) => e.statusCode)),
      ...Array.from({ length: 3 }, () => late.runPayout(kind, w.id)),
      late.sweep(),
      engine({ later: PAST_RETENTION }).sweep(),
    ]);
    expect(results.slice(0, 6)).toEqual([409, 409, 409, "nothing_owed", "nothing_owed", "nothing_owed"]);
    driver += await prune(w.driverId);
    owner += await prune(w.ownerId);
    await paidOnce(w, { driver, owner });
  });

  it.each([...PAYMENT_STEPS, ...PAYOUT_STEPS])("a crash after '%s', a restart, pruning and every worker again: one debit, one credit", async (crashAt) => {
    const w = await awaiting(kind);
    const dead = engine({
      afterStep: async (step) => {
        if (step === crashAt) throw new Error("the process died");
      },
    });
    await dead.pay(kind, w.driverId, w.id).catch(() => undefined);
    // The restart. A claim that moved nothing is released, so the driver pays again; anything further on is finished.
    const restarted = engine({ later: LATER });
    await restarted.sweep();
    if (crashAt === "claimed") await engine().pay(kind, w.driverId, w.id);
    await restarted.sweep();
    const driver = await prune(w.driverId);
    const owner = await prune(w.ownerId);
    await settledAndDropped(w.driverId, w.id);
    await settledAndDropped(w.ownerId, w.id);
    await Promise.all([
      engine({ later: PAST_RETENTION }).sweep(),
      engine().runPayout(kind, w.id),
      engine()
        .pay(kind, w.driverId, w.id)
        .catch(() => undefined),
    ]);
    await paidOnce(w, { driver, owner });
    expect(await linesOf(w.driverId, "booking")).toBe(kind === "booking" ? 2 : 1); // the energy, and a booking's fee
  });
});

describe("a closure refund, for workers holding an old copy of the booking", () => {
  async function cancelled() {
    const p = await party();
    const id = await bookSlot(p);
    const before = await balance(p.driverId);
    await p.agent.patch(`/bookings/${id}/cancel`).send({}).expect(200);
    /** The booking as a worker read it before the refund was made. */
    const oldCopy = async () => {
      const copy = (await Booking.findById(id))!;
      copy.closureRefund = { ...copy.closureRefund!, state: "pending" };
      return copy;
    };
    return { ...p, id, before, oldCopy };
  }

  it("that starts after the marker is gone, several at once, credits nothing", async () => {
    const c = await cancelled();
    const driver = await prune(c.driverId);
    await settledAndDropped(c.driverId, c.id);
    const copies = await Promise.all([c.oldCopy(), c.oldCopy(), c.oldCopy()]);
    const results = await Promise.all([...copies.map((b) => bookingService.settleClosureRefund(b)), bookingService.reconcileOrphans()]);
    expect(results.slice(0, 3)).toEqual([false, false, false]);
    expect(await balance(c.driverId)).toBe(c.before + FEE + driver);
    expect(await linesOf(c.driverId, "refund")).toBe(1);
  });

  it("several stalled before the credit at once credit nothing when they wake", async () => {
    const p = await party();
    const id = await bookSlot(p);
    const before = await balance(p.driverId);
    const first = pauseNextCredit();
    const cancel = p.agent
      .patch(`/bookings/${id}/cancel`)
      .send({})
      .then((r) => r);
    await first.arrived;
    const second = pauseNextCredit();
    const sweep = bookingService.reconcileOrphans();
    await second.arrived;
    const third = (await Booking.findById(id))!;
    expect(await bookingService.settleClosureRefund(third)).toBe(true);
    const driver = await prune(p.driverId);
    await settledAndDropped(p.driverId, id);
    first.open();
    second.open();
    expect((await cancel).status).toBe(200);
    await sweep;
    expect(await balance(p.driverId)).toBe(before + FEE + driver);
    expect(await linesOf(p.driverId, "refund")).toBe(1);
  });
});

/** The two payouts of a booking fee to the owner that no energy payment starts. */
describe("a booking fee paid to the owner, for workers that are late", () => {
  async function keptFee(beforeDecision: () => void = () => {}) {
    const p = await party();
    const id = await bookSlot(p);
    await p.ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    // Inside the free-cancellation window, so the owner decides.
    await Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() + 3_600_000), endsAt: new Date(Date.now() + 7_200_000) });
    await p.agent.patch(`/bookings/${id}/cancel`).send({ reason: "Plans changed" }).expect(200);
    const driverBefore = await balance(p.driverId);
    const ownerBefore = await balance(p.ownerId);
    beforeDecision();
    const decided = p.ownerAgent
      .patch(`/owner/bookings/${id}/cancellation/reject`)
      .send({})
      .then((r) => r);
    return { ...p, id, driverBefore, ownerBefore, decided };
  }
  const writeOff = (id: string, through = engine()) =>
    new StuckPaymentService([bookingAdapter, walkInAdapter], new StationRepository() as unknown as IStationSource, through, notify).writeOff(
      "booking",
      "65a000000000000000000001",
      id,
      "driver unreachable for weeks",
    );

  /** Prunes, lets every kind of late worker run at once, and checks the owner has the fee exactly once. */
  async function lateWorkersMoveNothing(w: { id: string; driverId: string; ownerId: string; driverBefore: number; ownerBefore: number }) {
    let owner = await prune(w.ownerId);
    await settledAndDropped(w.ownerId, w.id);
    const late = engine({ later: PAST_RETENTION });
    expect(await Promise.all([late.runPayout("booking", w.id), late.runPayout("booking", w.id)])).toEqual(["nothing_owed", "nothing_owed"]);
    await Promise.all([late.sweep(), engine({ later: PAST_RETENTION }).sweep(), bookingService.reconcileOrphans()]);
    owner += await prune(w.ownerId);
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + FEE + owner);
    expect(await balance(w.driverId)).toBe(w.driverBefore);
    expect(await linesOf(w.ownerId, "earning")).toBe(1);
  }

  it("a kept cancellation fee: late workers credit nothing", async () => {
    const w = await keptFee();
    expect((await w.decided).status).toBe(200);
    await lateWorkersMoveNothing(w);
  });

  it("a kept cancellation fee: a worker stalled before the credit credits nothing", async () => {
    let stall!: ReturnType<typeof pauseNextCredit>;
    const w = await keptFee(() => (stall = pauseNextCredit()));
    await stall.arrived;
    await engine({ later: LATER }).sweep();
    const owner = await prune(w.ownerId);
    await settledAndDropped(w.ownerId, w.id);
    stall.open();
    expect((await w.decided).status).toBe(200);
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + FEE + owner);
    expect(await linesOf(w.ownerId, "earning")).toBe(1);
  });

  it("a written-off booking's fee: late workers and a repeated write-off move nothing", async () => {
    const w = await awaiting("booking");
    await writeOff(w.id);
    await lateWorkersMoveNothing(w);
    await expect(writeOff(w.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("a written-off booking's fee: a worker stalled before the credit credits nothing", async () => {
    const w = await awaiting("booking");
    const a = stalledAt("payout_decided");
    const first = writeOff(w.id, a.engine);
    await a.arrived;
    await engine({ later: LATER }).sweep();
    const owner = await prune(w.ownerId);
    await settledAndDropped(w.ownerId, w.id);
    a.open();
    await first;
    expect(await balance(w.ownerId)).toBe(w.ownerBefore + FEE + owner);
    expect(await balance(w.driverId)).toBe(w.driverBefore);
    expect(await linesOf(w.ownerId, "earning")).toBe(1);
  });
});
