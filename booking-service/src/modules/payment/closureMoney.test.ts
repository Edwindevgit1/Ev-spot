/*
 * The money a booking's closure or completion moves outside the energy payment itself: the refund to the driver and the kept
 * booking fee on a cancellation or rejection, and the refund of unused energy that an older booking paid up front. Real app,
 * throwaway MongoDB. A crash is simulated at one write boundary: that write and every later money write fail until the
 * "restart", after which only the sweeps run. Every case then has the driver and the owner credited exactly once.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration";

const { signedIn } = await setupIntegration("evspot_closure_money_test");
const { Station } = await import("../../../../server/src/modules/station/models/station.model.js");
const { Booking } = await import("../booking/models/booking.model");
const { Wallet, WalletTransaction } = await import("../../../../server/src/modules/wallet/models/wallet.model.js");
const { WalletRepository } = await import("../../../../server/src/modules/wallet/repositories/wallet.repository.js");
const { BookingRepository } = await import("../booking/repositories/booking.repository");
const { OwnerSubscription, CommissionTransaction } = await import("../../../../server/src/modules/subscription/models/subscription.model.js");
const { SubscriptionRepository } = await import("../../../../server/src/modules/subscription/repositories/subscription.repository.js");
const { CommissionService } = await import("../../../../server/src/modules/subscription/services/commission.service.js");
const { WalletService } = await import("../../../../server/src/modules/wallet/services/wallet.service.js");
const { bookingService, energyPayments } = await import("../../test/dependencies");
const { EnergyPaymentService, PAYOUT_STEPS } = await import("./energyPayment.service");
const { bookingAdapter, walkInAdapter } = await import("./energyPayment.adapters");

const FEE = 3000;
const TARIFF = 1200; // ₹12 per kWh
const PREPAID = 12_000; // an older booking's energy, paid up front: 10 kWh
const HOUR = 3_600_000;
const LATER = 10 * 60_000;

/* ------------------------------------------------------------- the crash */

const WINDOWS = {
  "before any money moves": [WalletRepository.prototype, ["credit", "creditEnergyOnce"]],
  "after a credit, before its history line": [WalletRepository.prototype, ["record", "recordOnce"]],
  "after the history line, before the refund is marked done": [BookingRepository.prototype, ["completeClosureRefund", "completeRefund"]],
  "after everything, before the marker is tidied": [WalletRepository.prototype, ["settleEnergyMarker"]],
} as const;
type Window = keyof typeof WINDOWS;

const WRITES: [object, string[]][] = [
  [WalletRepository.prototype, ["credit", "creditEnergyOnce", "record", "recordOnce", "settleEnergyMarker"]],
  [BookingRepository.prototype, ["completeRefund", "completeClosureRefund", "setRefundTransaction", "deferRefund", "deferClosureRefund"]],
];

/** The process dies at this boundary: the chosen write, and every money write after it, fails until `restart`. */
function dieAt(window: Window): { restart: () => void } {
  const [target, names] = WINDOWS[window];
  let dead = false;
  const spies = WRITES.flatMap(([proto, methods]) =>
    methods.map((method) => {
      const real = (proto as Record<string, (...a: unknown[]) => unknown>)[method]!;
      return vi.spyOn(proto as Record<string, (...a: unknown[]) => unknown>, method).mockImplementation(function (this: unknown, ...args: unknown[]) {
        if (dead || (proto === target && (names as readonly string[]).includes(method))) {
          dead = true;
          return Promise.reject(new Error(`the process died: ${window}`));
        }
        return real.apply(this, args) as unknown;
      });
    }),
  );
  return { restart: () => spies.forEach((s) => s.mockRestore()) };
}

afterEach(() => vi.restoreAllMocks());

const engine = (later = LATER, afterStep?: (step: string) => void) =>
  new EnergyPaymentService(
    [bookingAdapter, walkInAdapter],
    new WalletService(new WalletRepository(), true),
    new CommissionService(new SubscriptionRepository()),
    vi.fn().mockResolvedValue(undefined),
    { now: () => new Date(Date.now() + later), ...(afterStep ? { afterStep } : {}) },
  );

/** What the two timers do after a restart. Run twice: a second pass must change nothing. */
async function sweeps(): Promise<void> {
  for (let pass = 0; pass < 2; pass++) {
    await bookingService.reconcileOrphans();
    await engine(LATER * (pass + 1)).sweep();
  }
}

/* ------------------------------------------------------------- the world */

let counter = 0;
const balance = async (userId: string): Promise<number> => (await Wallet.findOne({ userId }))?.balancePaise ?? 0;

interface World {
  id: string;
  ownerId: string;
  driverId: string;
  ownerAgent: Agent;
  driverAgent: Agent;
  driverBefore: number;
  ownerBefore: number;
}

/** A confirmed booking. `prepaid` makes it an older one that paid for energy up front; `fee: 0` one from before the fee. */
async function confirmed(o: { prepaid?: number; fee?: number; slot?: "soon" | "later"; keyed?: boolean; pending?: boolean } = {}): Promise<World> {
  const n = ++counter;
  const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
  const station = await Station.create({
    code: `EVS-${7000 + n}`,
    ownerId: owner.id,
    name: `Closure Hub ${n}`,
    address: "Marine Drive, Kochi",
    latitude: 9.98,
    longitude: 76.28,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    providerType: "station_owner",
    reviewStatus: "approved",
    tariffPaisePerKwh: TARIFF,
  });
  const { account: driver, agent: driverAgent } = await signedIn();
  const car = await driverAgent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-CM-${3000 + n}`, batteryKwh: 40, connectorType: "CCS2" });
  await driverAgent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
  const startsAt = new Date();
  startsAt.setUTCDate(startsAt.getUTCDate() + 2);
  startsAt.setUTCHours(4, 30, 0, 0);
  // Without a clientRequestId, as the web app books; with one, as the agent does.
  const booked = await driverAgent
    .post("/bookings")
    .send({
      socCurrent: 20,
      socTarget: 80,
      stationId: station.id,
      carId: car.body.data.car.id,
      startsAt: startsAt.toISOString(),
      chargerIndex: 0,
      ...(o.keyed ? { clientRequestId: `closure-key-${String(n).padStart(4, "0")}-000000000` } : {}),
    })
    .expect(201);
  const id = booked.body.data.booking.id as string;
  if (!o.pending) await ownerAgent.patch(`/owner/bookings/${id}/confirm`).expect(200);
  const fee = o.fee ?? FEE;
  const prepaid = o.prepaid ?? 0;
  if (prepaid || fee !== FEE) {
    await Booking.collection.updateOne({ _id: (await Booking.findById(id))!._id }, { $set: { bookingFeePaise: fee, energyPaise: prepaid, amountPaise: fee + prepaid } });
    await Wallet.updateOne({ userId: driver.id }, { $inc: { balancePaise: FEE - fee - prepaid } });
  }
  // Within 3 hours of the slot, a cancellation needs the owner's decision.
  if (o.slot === "soon") await Booking.updateOne({ _id: id }, { $set: { startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR) } });
  return { id, ownerId: owner.id, driverId: driver.id, ownerAgent, driverAgent, driverBefore: await balance(driver.id), ownerBefore: await balance(owner.id) };
}

async function lateRequest(o: { prepaid?: number; fee?: number; keyed?: boolean } = {}): Promise<World> {
  const w = await confirmed({ ...o, slot: "soon" });
  await w.driverAgent.patch(`/bookings/${w.id}/cancel`).send({ reason: "Plans changed" }).expect(200);
  return w;
}

async function ongoing(o: { prepaid?: number; commission?: boolean } = {}): Promise<World> {
  const w = await confirmed(o);
  await w.ownerAgent.patch(`/owner/bookings/${w.id}/start`).expect(200);
  if (o.commission) {
    await OwnerSubscription.updateOne({ ownerId: w.ownerId }, { $set: { planType: "commission", "pricing.commissionPercent": 10 } });
  }
  return w;
}

/** A record as the oldest bookings are: no fee and no energy fields at all, only the total paid up front. */
async function withoutPriceFields(w: World): Promise<World> {
  await Booking.collection.updateOne({ _id: (await Booking.findById(w.id))!._id }, { $set: { amountPaise: PREPAID }, $unset: { bookingFeePaise: "", energyPaise: "" } });
  await Wallet.updateOne({ userId: w.driverId }, { $inc: { balancePaise: FEE - PREPAID } });
  return { ...w, driverBefore: await balance(w.driverId) };
}

/** The slot has begun; the next time bookings are read, what nobody answered is closed. */
async function slotBegins(w: World): Promise<unknown> {
  await Booking.updateOne({ _id: w.id }, { $set: { startsAt: new Date(Date.now() - HOUR) } });
  return await w.driverAgent.get("/bookings");
}

const decide = (w: World, decision: "approve" | "reject") => w.ownerAgent.patch(`/owner/bookings/${w.id}/cancellation/${decision}`).send({});

/** Exactly what each side got, and nothing left owing. */
async function settled(w: World, driver: number, owner: number): Promise<void> {
  expect((await balance(w.driverId)) - w.driverBefore).toBe(driver);
  expect((await balance(w.ownerId)) - w.ownerBefore).toBe(owner);
  const refunds = await WalletTransaction.find({ userId: w.driverId, type: "refund", bookingId: w.id });
  expect(refunds.map((r) => r.amountPaise)).toEqual(driver ? [driver] : []);
  const earnings = await WalletTransaction.find({ userId: w.ownerId, type: "earning", bookingId: w.id });
  expect(earnings.map((r) => r.amountPaise)).toEqual(owner ? [owner] : []);
  const b = (await Booking.findById(w.id))!;
  if (driver) {
    expect((b.clientRequestId ? b.refundObligation : b.closureRefund)?.state).toBe("done");
    expect(b.refundTransactionId).toBeTruthy();
  }
  if (owner) expect(b.payout?.state).toBe("done");
}

/* ------------------------------------------------------------- the flows */

interface Flow {
  name: string;
  setup: () => Promise<World>;
  act: (w: World) => PromiseLike<unknown>;
  driver: number;
  owner: number;
}

const COMMISSION_NET = Math.round((FEE + 4 * TARIFF) * 0.9);

const FLOWS: Flow[] = [
  {
    name: "owner rejects a pending booking",
    setup: () => confirmed({ pending: true }),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/reject`).send({ reason: "Charger is broken" }),
    driver: FEE,
    owner: 0,
  },
  {
    name: "older prepaid pending booking rejected",
    setup: () => confirmed({ pending: true, prepaid: PREPAID }),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/reject`).send({ reason: "Charger is broken" }),
    driver: FEE + PREPAID,
    owner: 0,
  },
  { name: "a pending booking expires", setup: () => confirmed({ pending: true }), act: slotBegins, driver: FEE, owner: 0 },
  { name: "an unanswered late cancellation is approved when the slot begins", setup: () => lateRequest({ prepaid: PREPAID }), act: slotBegins, driver: FEE + PREPAID, owner: 0 },
  { name: "a record with no price fields, late cancellation rejected", setup: async () => await withoutPriceFields(await lateRequest()), act: (w) => decide(w, "reject"), driver: PREPAID, owner: 0 },
  {
    name: "a record with no price fields, completed with unused energy",
    setup: async () => await withoutPriceFields(await ongoing()),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: 4 }),
    driver: PREPAID - 4 * TARIFF,
    owner: 4 * TARIFF,
  },
  {
    name: "a prepaid booking that used exactly what was paid for",
    setup: () => ongoing({ prepaid: PREPAID }),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: PREPAID / TARIFF }),
    driver: 0,
    owner: FEE + PREPAID,
  },
  { name: "rejected late cancellation: the fee goes to the station", setup: () => lateRequest(), act: (w) => decide(w, "reject"), driver: 0, owner: FEE },
  { name: "agent booking, late cancellation rejected", setup: () => lateRequest({ keyed: true }), act: (w) => decide(w, "reject"), driver: 0, owner: FEE },
  { name: "approved late cancellation: the fee goes back", setup: () => lateRequest(), act: (w) => decide(w, "approve"), driver: FEE, owner: 0 },
  { name: "free cancellation", setup: () => confirmed(), act: (w) => w.driverAgent.patch(`/bookings/${w.id}/cancel`).send({}), driver: FEE, owner: 0 },
  {
    name: "owner cancels a confirmed booking",
    setup: () => confirmed(),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/cancel`).send({ reason: "Charger is broken" }),
    driver: FEE,
    owner: 0,
  },
  { name: "older prepaid booking, late cancellation rejected", setup: () => lateRequest({ prepaid: PREPAID }), act: (w) => decide(w, "reject"), driver: PREPAID, owner: FEE },
  { name: "older prepaid booking, late cancellation approved", setup: () => lateRequest({ prepaid: PREPAID }), act: (w) => decide(w, "approve"), driver: FEE + PREPAID, owner: 0 },
  { name: "booking from before the fee existed, late cancellation rejected", setup: () => lateRequest({ prepaid: PREPAID, fee: 0 }), act: (w) => decide(w, "reject"), driver: PREPAID, owner: 0 },
  {
    name: "older prepaid booking completed with unused energy",
    setup: () => ongoing({ prepaid: PREPAID }),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: 4 }),
    driver: PREPAID - 4 * TARIFF,
    owner: FEE + 4 * TARIFF,
  },
  {
    name: "the same, with the owner on the commission plan",
    setup: () => ongoing({ prepaid: PREPAID, commission: true }),
    act: (w) => w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: 4 }),
    driver: PREPAID - 4 * TARIFF,
    owner: COMMISSION_NET,
  },
];

describe.each(FLOWS)("$name", (flow) => {
  it("moves the money once", async () => {
    const w = await flow.setup();
    await flow.act(w);
    await sweeps();
    await settled(w, flow.driver, flow.owner);
  });

  it.each(Object.keys(WINDOWS) as Window[])("survives a crash %s", async (window) => {
    const w = await flow.setup();
    const crash = dieAt(window);
    await flow.act(w);
    crash.restart();
    await sweeps();
    await settled(w, flow.driver, flow.owner);
  });
});

describe("the owner's payout from a completed older booking, step by step", () => {
  it.each(PAYOUT_STEPS)("a crash after the payout step %s: the owner is paid once and the commission taken once", async (step) => {
    const w = await ongoing({ prepaid: PREPAID, commission: true });
    let dead = true;
    const real = energyPayments.runPayout.bind(energyPayments);
    vi.spyOn(energyPayments, "runPayout").mockImplementation((kind, id) =>
      dead
        ? engine(0, (s) => {
            if (s === step) throw new Error("the process died");
          }).runPayout(kind, id)
        : real(kind, id),
    );
    await w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: 4 }).expect(200);
    dead = false;
    await sweeps();
    await settled(w, PREPAID - 4 * TARIFF, COMMISSION_NET);
    expect(await CommissionTransaction.countDocuments({ bookingId: w.id })).toBe(1);
    expect((await CommissionTransaction.findOne({ bookingId: w.id }))!.settlement).toBe("retained");
  });
});

describe("retries, concurrency and stale claims", () => {
  it("approve and reject at the same moment: one decision, and only its money", async () => {
    const w = await lateRequest({ prepaid: PREPAID });
    const [a, r] = await Promise.all([decide(w, "approve"), decide(w, "reject")]);
    expect([a.status, r.status].sort()).toEqual([200, 409]);
    await sweeps();
    await (a.status === 200 ? settled(w, FEE + PREPAID, 0) : settled(w, PREPAID, FEE));
  });

  it("repeated and simultaneous completions of a prepaid booking refund and pay once", async () => {
    const w = await ongoing({ prepaid: PREPAID, commission: true });
    const complete = () => w.ownerAgent.patch(`/owner/bookings/${w.id}/complete`).send({ consumedKwh: 4 });
    const results = await Promise.all([complete(), complete(), complete()]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await complete()).status).toBe(409);
    await sweeps();
    await settled(w, PREPAID - 4 * TARIFF, COMMISSION_NET);
  });

  it("many sweeps at once apply an owed refund and fee once", async () => {
    const w = await lateRequest({ prepaid: PREPAID });
    const crash = dieAt("before any money moves");
    await decide(w, "reject");
    crash.restart();
    await Promise.all(Array.from({ length: 8 }, () => bookingService.reconcileOrphans()));
    await Promise.all(Array.from({ length: 8 }, () => engine().sweep()));
    await sweeps();
    await settled(w, PREPAID, FEE);
  });

  it("a refund worker that stalls past its claim and then resumes credits nothing more and cannot reopen the refund", async () => {
    const w = await lateRequest({ prepaid: PREPAID });
    const crash = dieAt("before any money moves");
    await decide(w, "approve");
    crash.restart();
    const repo = new BookingRepository();
    const stale = (await repo.claimClosureRefund(new Date(), 60_000))!;
    expect(stale._id.toString()).toBe(w.id);
    const taker = (await repo.claimClosureRefund(new Date(Date.now() + 120_000), 60_000))!;
    await bookingService.settleClosureRefund(taker);
    await bookingService.settleClosureRefund(stale);
    await repo.deferClosureRefund(stale._id, new Date(), 60_000);
    await sweeps();
    await settled(w, FEE + PREPAID, 0);
  });

  it("the sweep never pays for bookings closed before this existed", async () => {
    const w = await confirmed({ prepaid: PREPAID });
    // As the old code left a booking after its refund: closed, with no refund record and no payout record.
    await Booking.updateOne({ _id: w.id }, { $set: { status: "cancelled", holdsSlot: false, refundedPaise: PREPAID, ownerEarnedPaise: FEE, paymentStatus: "partially_refunded" } });
    await sweeps();
    expect(await balance(w.driverId)).toBe(w.driverBefore);
    expect(await balance(w.ownerId)).toBe(w.ownerBefore);
    expect((await Booking.findById(w.id))!.payout).toBeUndefined();
  });
});

describe("workers calling the same step directly, without the sweep's claim between them", () => {
  it("eight at once settle one refund once", async () => {
    const w = await lateRequest({ prepaid: PREPAID });
    const crash = dieAt("before any money moves");
    await decide(w, "approve");
    crash.restart();
    const copies = await Promise.all(Array.from({ length: 8 }, async () => (await Booking.findById(w.id))!));
    await Promise.all(copies.map((b) => bookingService.settleClosureRefund(b)));
    await sweeps();
    await settled(w, FEE + PREPAID, 0);
  });

  it("eight at once pay one kept fee once", async () => {
    const w = await lateRequest();
    const crash = dieAt("before any money moves");
    await decide(w, "reject");
    crash.restart();
    await Promise.all(Array.from({ length: 8 }, () => engine().runPayout("booking", w.id)));
    await sweeps();
    await settled(w, 0, FEE);
  });

  it("two refunds to one driver's wallet at the same moment both arrive, once each", async () => {
    const first = await lateRequest();
    const second = await lateRequest();
    // Move the second booking to the first driver, so both credits contend for one wallet.
    await Booking.updateOne({ _id: second.id }, { $set: { userId: first.driverId } });
    const before = await balance(first.driverId);
    const crash = dieAt("before any money moves");
    await decide(first, "approve");
    await decide(second, "approve");
    crash.restart();
    const both = await Promise.all([first, second, first, second].map(async (w) => (await Booking.findById(w.id))!));
    await Promise.all(both.map((b) => bookingService.settleClosureRefund(b)));
    await sweeps();
    expect((await balance(first.driverId)) - before).toBe(2 * FEE);
    expect(await WalletTransaction.countDocuments({ userId: first.driverId, type: "refund" })).toBe(2);
  });
});

describe("a kept fee's payout, step by step", () => {
  it.each(PAYOUT_STEPS.filter((s) => s !== "commission_record" && s !== "payout_decided"))("a crash after the step %s: the owner is paid once, and no commission is taken", async (step) => {
    const w = await lateRequest();
    await OwnerSubscription.updateOne({ ownerId: w.ownerId }, { $set: { planType: "commission", "pricing.commissionPercent": 10 } });
    let dead = true;
    let reached = false;
    const real = energyPayments.runPayout.bind(energyPayments);
    vi.spyOn(energyPayments, "runPayout").mockImplementation((kind, id) =>
      dead
        ? engine(0, (s) => {
            if (s !== step) return;
            reached = true;
            throw new Error("the process died");
          }).runPayout(kind, id)
        : real(kind, id),
    );
    await decide(w, "reject").expect(200);
    expect(reached).toBe(true);
    dead = false;
    await sweeps();
    await settled(w, 0, FEE);
    expect(await CommissionTransaction.countDocuments({ bookingId: w.id })).toBe(0);
  });
});

describe("the refund sweep itself", () => {
  it("a refund that keeps failing is put back with a delay and does not hold up the next one", async () => {
    const stuck = await lateRequest();
    const next = await lateRequest();
    const crash = dieAt("before any money moves");
    await decide(stuck, "approve");
    await decide(next, "approve");
    crash.restart();
    const real = WalletRepository.prototype.creditEnergyOnce;
    vi.spyOn(WalletRepository.prototype, "creditEnergyOnce").mockImplementation(function (this: InstanceType<typeof WalletRepository>, userId, ...rest) {
      return userId === stuck.driverId ? Promise.reject(new Error("this wallet cannot be written")) : real.call(this, userId, ...rest);
    });
    await bookingService.reconcileOrphans();
    await settled(next, FEE, 0);
    const owed = (await Booking.findById(stuck.id))!.closureRefund!;
    expect(owed.state).toBe("pending");
    expect(owed.attempts).toBe(1);
    expect(owed.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    vi.restoreAllMocks();
    await Booking.updateOne({ _id: stuck.id }, { $set: { "closureRefund.nextAttemptAt": new Date(Date.now() - 1000) } });
    await sweeps();
    await settled(stuck, FEE, 0);
  });

  it("has its partial index", async () => {
    await Booking.init();
    const index = (await Booking.collection.indexes()).find((i) => i.key["closureRefund.nextAttemptAt"] === 1);
    expect(index?.partialFilterExpression).toEqual({ "closureRefund.state": "pending" });
  });
});
