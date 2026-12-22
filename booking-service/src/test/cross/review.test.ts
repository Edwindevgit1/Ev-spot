/*
 * Cases the report got wrong, or could: records changing while it reads them, records written by older code, and damage it
 * could not see. A throwaway database.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appWorld, FEE, PRICE, DAY } from "./testWorld";

const world = await appWorld("evspot_reconciliation_review_test");
const { mongoose, models, owner, driver, bookedId, charged, paidBooking, walkInSession } = world;
const { Booking, WalletTransaction, Wallet, SubscriptionPayment, OwnerSubscription, RevenueEntry, CommissionTransaction } = models;
const { reconcile, settled } = await import("./testWorld");
const { core, coreDatabase, walletDatabase } = await import("../core.setup");
const SERVER_DIR = new URL("../../../../server", import.meta.url).pathname.replace(/%20/g, " ");
type Report = import("../../../../server/src/modules/reconciliation/report.js").ReconciliationReport;
type Options = import("../../../../server/src/modules/reconciliation/report.js").ReconcileOptions;

beforeAll(world.start);
afterEach(() => vi.restoreAllMocks());

const about = async (id: string, grace = 0) => (await reconcile(new Date(), grace)).findings.filter((f) => Object.values(f.refs).flat().includes(id));
const codes = (f: Report["findings"]) => f.map((x) => `${x.severity}:${x.code}`).sort();
const confirmed = (r: Report) => r.findings.filter((f) => f.severity === "confirmed");
const line = { balanceAfterPaise: 0, note: "Old line" };
/** Runs `act` once, straight after the report has read `name` for the first time. */
const during = (name: string, act: () => Promise<unknown>): Options => {
  let done = false;
  return {
    afterRead: async (read) => {
      if (read !== name || done) return;
      done = true;
      await act();
    },
  };
};
/** The report's start, so that nothing written while it runs counts as old. */
const run = (options: Options) => reconcile(new Date(), 0, options);
/** Makes everything about a booking look long untouched. */
const age = (id: string) => Booking.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { updatedAt: new Date(Date.now() - 30 * DAY) } });

describe("records that change while the report reads them", () => {
  it("a cancellation, a payment, a top-up by a new user and a new plan payment are never confirmed faults", async () => {
    const o = await owner();
    const d = await driver();
    const cancelled = await bookedId(d, o);
    const unpaid = await charged(d, o);
    await Promise.all([age(cancelled), age(unpaid)]);
    await run({}); // clean to begin with
    for (const [name, act] of [
      ["sessions", () => d.agent.patch(`/bookings/${cancelled}/cancel`).send({}).expect(200)],
      ["sessions", () => d.agent.patch(`/bookings/${unpaid}/pay`).expect(200)],
      ["wallets", () => driver()],
      ["plans", () => owner()],
    ] as const) {
      const report = await run(during(name, act));
      expect(confirmed(report), name).toEqual([]);
    }
  });

  it("a real fault stays confirmed while other records change", async () => {
    const d = await driver();
    await Wallet.updateOne({ userId: d.id }, { $inc: { balancePaise: -FEE } });
    const report = await run(during("sessions", () => driver()));
    expect(confirmed(report).filter((f) => f.refs.userId === d.id)).toMatchObject([{ code: "balance_mismatch", amountPaise: FEE }]);
    await Wallet.updateOne({ userId: d.id }, { $inc: { balancePaise: FEE } });
  });

  it("live traffic during repeated runs raises nothing", async () => {
    const o = await owner();
    const d = await driver();
    let stop = false;
    const traffic = (async () => {
      while (!stop) {
        const id = await paidBooking(d, o);
        const other = await bookedId(d, o);
        await d.agent.patch(`/bookings/${other}/cancel`).send({}).expect(200);
        expect(id).toBeTruthy();
      }
    })();
    for (let i = 0; i < 8; i++) expect(confirmed(await reconcile(new Date()))).toEqual([]);
    stop = true;
    await traffic;
    expect((await reconcile(new Date(), 0)).findings.filter((f) => f.refs.userId === d.id || f.refs.userId === o.id)).toEqual([]);
  }, 60_000);
});

describe("records written by older code", () => {
  it("an energy charge that lost a race and was returned is not a duplicate", async () => {
    const o = await owner();
    const d = await driver();
    const booking = await paidBooking(d, o);
    const walk = await walkInSession(d, o);
    await d.agent.post(`/walk-ins/${walk}/pay`).expect(200);
    for (const amount of [12_000]) {
      // As the old inline paths wrote it: debit, then the whole amount back, neither with a request key.
      await WalletTransaction.create({ ...line, userId: d.id, type: "booking", direction: "debit", amountPaise: amount, note: "Energy used (10 kWh)", bookingId: booking });
      await WalletTransaction.create({ ...line, userId: d.id, type: "refund", direction: "credit", amountPaise: amount, note: "Unused energy refunded", bookingId: booking });
      await WalletTransaction.create({ ...line, userId: d.id, type: "booking", direction: "debit", amountPaise: amount, note: "Energy used at Ledger Hub" });
      await WalletTransaction.create({ ...line, userId: d.id, type: "refund", direction: "credit", amountPaise: amount, note: "Unused energy refunded" });
    }
    expect((await reconcile(new Date(), 0)).findings.filter((f) => f.refs.userId === d.id)).toEqual([]);
  });

  it("a payment older than the first revenue line is not a confirmed loss", async () => {
    const o = await owner();
    const payment = (await SubscriptionPayment.findOne({ ownerId: o.id }))!;
    await RevenueEntry.deleteOne({ paymentId: payment._id });
    await SubscriptionPayment.collection.updateOne({ _id: payment._id }, { $set: { paidAt: new Date(Date.now() - 400 * DAY) } });
    expect(codes(await about(o.id))).toEqual(["ambiguous:revenue_entry_missing"]);
  });

  it("an earning for a session that never recorded what the owner earned is ambiguous", async () => {
    const o = await owner();
    const d = await driver();
    const id = await paidBooking(d, o);
    await settled();
    await Booking.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { payout: 1, ownerEarnedPaise: 1 } });
    expect((await about(id)).filter((f) => f.severity === "confirmed")).toEqual([]);
  });
});

describe("bookings cancelled before refunds were counted on them", () => {
  const AMOUNT = 50_000;
  /**
   * A cancelled booking as the earliest versions left it ("Slot booked", then "Booking refunded"; no refundedPaise, no owner,
   * no line ids), with the given charges and refunds, and a balance that agrees with them so only the booking is judged.
   */
  async function legacy(debits: number[], refunds: number[], record: object = {}) {
    const d = await driver();
    const id = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId(d.id);
    const old = new Date(Date.now() - 100 * DAY);
    await settled();
    await Booking.collection.insertOne({
      _id: id,
      userId,
      stationId: new mongoose.Types.ObjectId(),
      amountPaise: AMOUNT,
      paymentStatus: "refunded",
      status: "cancelled",
      startsAt: old,
      endsAt: old,
      createdAt: old,
      updatedAt: old,
      cancelledAt: old,
      ...record,
    });
    const entry = { userId, bookingId: id, balanceAfterPaise: 0, createdAt: old, updatedAt: old };
    const lines = [
      ...debits.map((amountPaise) => ({ ...entry, type: "booking", direction: "debit", amountPaise, note: "Slot booked" })),
      ...refunds.map((amountPaise) => ({ ...entry, type: "refund", direction: "credit", amountPaise, note: "Booking refunded" })),
    ];
    if (lines.length) await WalletTransaction.collection.insertMany(lines);
    await Wallet.collection.updateOne({ userId }, { $inc: { balancePaise: refunds.reduce((a, b) => a + b, 0) - debits.reduce((a, b) => a + b, 0) } });
    return { id: id.toString(), userId: d.id };
  }
  const found = async (b: { id: string; userId: string }) => (await about(b.userId)).map((f) => ({ code: f.code, severity: f.severity, amountPaise: f.amountPaise }));

  it("one matching refund line proves the refund: no finding", async () => {
    expect(await found(await legacy([AMOUNT], [AMOUNT]))).toEqual([]);
  });

  it("no refund line: the refund is missing", async () => {
    expect(await found(await legacy([AMOUNT], []))).toEqual([{ code: "booking_refund_missing", severity: "confirmed", amountPaise: AMOUNT }]);
  });

  it("a partial refund, a second one, and one for too much are all reported", async () => {
    expect(await found(await legacy([AMOUNT], [30_000]))).toEqual([{ code: "booking_refund_missing", severity: "confirmed", amountPaise: 20_000 }]);
    expect(await found(await legacy([AMOUNT], [AMOUNT, AMOUNT]))).toEqual([{ code: "booking_refund_duplicated", severity: "confirmed", amountPaise: AMOUNT }]);
    expect(await found(await legacy([AMOUNT], [70_000]))).toEqual([{ code: "booking_refund_unrecorded", severity: "confirmed", amountPaise: 20_000 }]);
  });

  it("charges and refunds that cancel out but are not the booking's amount do not prove it", async () => {
    expect(await found(await legacy([30_000], [30_000]))).toEqual([{ code: "booking_refund_unproven", severity: "confirmed", amountPaise: 20_000 }]);
  });

  it("no wallet history at all is not proof either, and stays ambiguous", async () => {
    expect(await found(await legacy([], []))).toEqual([{ code: "booking_history_untraceable", severity: "ambiguous", amountPaise: AMOUNT }]);
  });

  it("a booking that does count its refunds is judged by that count, as before", async () => {
    expect(await found(await legacy([AMOUNT], [AMOUNT], { refundedPaise: AMOUNT }))).toEqual([]);
    expect(await found(await legacy([AMOUNT], [], { refundedPaise: AMOUNT }))).toEqual([{ code: "booking_refund_missing", severity: "confirmed", amountPaise: AMOUNT }]);
    // A recorded zero is a count, not an absent one.
    expect(await found(await legacy([AMOUNT], [AMOUNT], { refundedPaise: 0 }))).toEqual([{ code: "booking_refund_unrecorded", severity: "confirmed", amountPaise: AMOUNT }]);
    expect(await found(await legacy([AMOUNT], [20_000], { refundedPaise: 20_000, paymentStatus: "partially_refunded" }))).toEqual([]);
  });

  it("only a booking marked fully refunded is read that way", async () => {
    expect(await found(await legacy([AMOUNT], [AMOUNT], { paymentStatus: "paid" }))).toEqual([{ code: "booking_refund_unrecorded", severity: "confirmed", amountPaise: AMOUNT }]);
  });
});

describe("damage that was not seen", () => {
  async function paid(model: "fixed" | "commission" = "fixed") {
    const o = await owner(model);
    const d = await driver();
    return { o, d, id: await paidBooking(d, o) };
  }

  it("a payout credited short, with the record agreeing", async () => {
    const { o, id } = await paid();
    await settled();
    await Booking.updateOne({ _id: id }, { "payout.netPaise": 100 });
    await WalletTransaction.updateOne({ userId: o.id, requestKey: `energy:${id}#earn` }, { amountPaise: 100 });
    expect(codes(await about(id))).toContain("confirmed:payout_net_wrong");
    await settled();
    await Booking.updateOne({ _id: id }, { "payout.netPaise": 15_000, "payout.grossPaise": 900 });
    expect(codes(await about(id))).toContain("confirmed:payout_gross_mismatch");
  });

  it("commission worked out wrongly, at another rate, on another amount, or never recorded", async () => {
    const { id } = await paid("commission");
    const record = (await CommissionTransaction.findOne({ bookingId: id }).lean())!;
    const set = (values: object) => CommissionTransaction.collection.updateOne({ _id: record._id }, { $set: values });
    await set({ commissionPaise: 1, ownerNetPaise: 14_999 });
    expect((await about(id)).map((f) => f.code)).toContain("commission_miscalculated");
    await set({ commissionPaise: 750, originalCommissionPaise: 750, ownerNetPaise: 14_250, commissionPercent: 5 });
    expect((await about(id)).map((f) => f.code)).toContain("commission_rate_differs");
    await set({ commissionPaise: 100, originalCommissionPaise: 100, ownerNetPaise: 900, grossPaise: 1000, commissionPercent: 10 });
    expect((await about(id)).map((f) => f.code)).toContain("commission_gross_mismatch");

    const other = await paid("commission");
    await CommissionTransaction.deleteOne({ bookingId: other.id });
    await settled();
    await Booking.updateOne({ _id: other.id }, { "payout.netPaise": 15_000, $unset: { "payout.commissionRecordId": 1 } });
    expect((await about(other.id)).filter((f) => f.code === "commission_possibly_missing")).toMatchObject([{ severity: "ambiguous", amountPaise: 1500 }]);
  });

  it("commission on a session that was cancelled, and a balance below zero", async () => {
    const { o, d } = await paid("commission");
    const cancelled = await bookedId(d, o);
    await d.agent.patch(`/bookings/${cancelled}/cancel`).send({}).expect(200);
    const record = (await CommissionTransaction.findOne({ ownerId: o.id }).lean())!;
    await CommissionTransaction.collection.insertOne({ ...record, _id: new mongoose.Types.ObjectId(), bookingId: new mongoose.Types.ObjectId(cancelled) });
    expect(codes(await about(cancelled))).toContain("confirmed:commission_on_uncharged_session");

    await Wallet.collection.updateOne({ userId: new mongoose.Types.ObjectId(d.id) }, { $set: { balancePaise: -100 } });
    expect(codes(await about(d.id))).toContain("confirmed:negative_balance");
  });

  it("one wallet line counted for two bookings", async () => {
    const { d, id } = await paid();
    await settled();
    const original = (await Booking.findById(id).lean())!;
    const copy = new mongoose.Types.ObjectId();
    await settled();
    await Booking.collection.insertOne({ ...original, _id: copy, clientRequestId: undefined, holdsSlot: false, payout: undefined, ownerId: undefined });
    expect((await about(d.id)).map((f) => f.code)).toContain("wallet_line_used_twice");
    await settled();
    await Booking.collection.deleteOne({ _id: copy });
  });

  it("a month inside the plan that nobody paid for, though a later one was", async () => {
    const o = await owner();
    const first = (await SubscriptionPayment.findOne({ ownerId: o.id }))!;
    const start = new Date(Date.now() - 70 * DAY);
    const at = (days: number) => new Date(start.getTime() + days * DAY);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { startDate: start, expiryDate: at(90) });
    await SubscriptionPayment.updateOne({ _id: first._id }, { periodStart: start, periodEnd: at(30) });
    const { _id, ...rest } = (await SubscriptionPayment.findById(first._id).lean())!;
    await SubscriptionPayment.collection.insertOne({ ...rest, providerOrderId: "o2", providerPaymentId: "p2", provider: "razorpay", kind: "renewal", periodStart: at(60), periodEnd: at(90) });
    await RevenueEntry.create({
      paymentId: (await SubscriptionPayment.findOne({ providerOrderId: "o2" }))!._id,
      ownerId: o.id,
      subscriptionId: o.subscriptionId,
      kind: "renewal",
      planType: "fixed",
      amountPaise: PRICE,
    });
    expect((await about(o.id)).map((f) => f.code)).toContain("runs_beyond_paid_time");
  });

  it("one month charged with no record and another recorded with no charge, which total the same", async () => {
    const o = await owner();
    await world.beforeKeyedCharges(o.id);
    const payment = (await SubscriptionPayment.findOne({ ownerId: o.id }))!;
    await SubscriptionPayment.collection.updateOne({ _id: payment._id }, { $set: { createdAt: new Date(Date.now() - 100 * DAY) } });
    expect((await about(o.id)).map((f) => f.code)).toEqual(expect.arrayContaining(["wallet_charge_without_payment", "wallet_payment_without_charge"]));
  });

  it("plan money returned although the payment stayed paid", async () => {
    const o = await owner();
    await WalletTransaction.create({ ...line, userId: o.id, type: "refund", direction: "credit", amountPaise: PRICE, note: "Subscription payment not completed. Money returned to your wallet." });
    expect((await about(o.id)).map((f) => f.code)).toContain("plan_refund_without_charge");
  });
});

describe("owner credits from the first walk-in code, which name no session", () => {
  const AMOUNT = 10_000;
  const WINDOW = 5_000;
  let clock = Date.now() - 200 * DAY;
  /** A moment no other case is near. */
  const moment = () => (clock += DAY);
  const oid = (s: string) => new mongoose.Types.ObjectId(s);

  /** A completed walk-in as the first code left it, its driver debit written at `at`. */
  async function walkIn(ownerId: string, at: number, record: object = {}) {
    const d = await driver();
    const [id, debit] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const when = new Date(at);
    await WalletTransaction.collection.insertOne({
      _id: debit,
      userId: oid(d.id),
      type: "booking",
      direction: "debit",
      amountPaise: AMOUNT,
      balanceAfterPaise: 0,
      note: "Energy used at a station",
      createdAt: when,
    });
    await Wallet.collection.updateOne({ userId: oid(d.id) }, { $inc: { balancePaise: -AMOUNT } });
    await core.mongoose.connection.db!.collection("walk_in_sessions").insertOne({
      _id: id,
      userId: oid(d.id),
      ownerId: oid(ownerId),
      stationId: new mongoose.Types.ObjectId(),
      status: "completed",
      consumedPaise: AMOUNT,
      ownerEarnedPaise: AMOUNT,
      paymentTransactionId: debit.toString(),
      createdAt: when,
      updatedAt: when,
      completedAt: when,
      ...record,
    });
    return { id: id.toString(), debit: debit.toString(), driverId: d.id };
  }
  /** An owner credit with no session id and no key, with the owner's balance moved to match. */
  async function credit(ownerId: string, at: number | undefined, amountPaise = AMOUNT) {
    const id = new mongoose.Types.ObjectId();
    await WalletTransaction.collection.insertOne({
      _id: id,
      userId: oid(ownerId),
      type: "earning",
      direction: "credit",
      amountPaise,
      balanceAfterPaise: 0,
      note: "Booking earnings",
      ...(at === undefined ? {} : { createdAt: new Date(at) }),
    });
    await Wallet.collection.updateOne({ userId: oid(ownerId) }, { $inc: { balancePaise: amountPaise } });
    return id.toString();
  }
  const newOwner = async () => (await world.ownerAccount()).id;
  /** What the report says about an owner and some walk-ins. */
  async function read(ownerId: string, ...walkIns: { id: string }[]) {
    const report = await run({});
    const ids = new Set([ownerId, ...walkIns.map((w) => w.id)]);
    const findings = report.findings.filter((f) =>
      Object.values(f.refs)
        .flat()
        .some((v) => ids.has(v as string)),
    );
    return { findings, codes: codes(findings), matches: report.inferredMatches.filter((m) => m.ownerId === ownerId), links: report.payoutLinks };
  }

  it("a single fitting credit is an inferred match with its evidence, not a finding", async () => {
    const o = await newOwner();
    const at = moment();
    const w = await walkIn(o, at);
    const line = await credit(o, at + 6);
    const { findings, matches, links } = await read(o, w);
    expect(findings).toEqual([]);
    expect(matches).toEqual([{ walkInId: w.id, ownerId: o, debitLineId: w.debit, creditLineId: line, amountPaise: AMOUNT, gapMs: 6, evidence: expect.stringContaining("Inferred") }]);
    expect(links.inferred).toBeGreaterThanOrEqual(1);
  });

  it("walk-ins of the same amount at different times each get their own credit, once", async () => {
    const o = await newOwner();
    const at = moment();
    const [first, second] = [await walkIn(o, at), await walkIn(o, at + 60_000)];
    const lines = [await credit(o, at + 4), await credit(o, at + 60_004)];
    const { findings, matches } = await read(o, first, second);
    expect(findings).toEqual([]);
    expect(new Map(matches.map((m) => [m.walkInId, m.creditLineId]))).toEqual(
      new Map([
        [first.id, lines[0]],
        [second.id, lines[1]],
      ]),
    );
  });

  it("two credits that fit one walk-in are both left unmatched", async () => {
    const o = await newOwner();
    const at = moment();
    const w = await walkIn(o, at);
    const lines = [await credit(o, at + 5), await credit(o, at + 900)];
    const { findings, codes: said, matches } = await read(o, w);
    expect(matches).toEqual([]);
    expect(said).toEqual(["ambiguous:payout_match_ambiguous", "ambiguous:unlinked_money_line", "ambiguous:unlinked_money_line"]);
    expect(findings.find((f) => f.code === "payout_match_ambiguous")!.refs.lineIds!.sort()).toEqual(lines.sort());
  });

  it("one credit that fits two walk-ins is given to neither", async () => {
    const o = await newOwner();
    const at = moment();
    const [first, second] = [await walkIn(o, at), await walkIn(o, at + 100)];
    await credit(o, at + 200);
    const { codes: said, matches } = await read(o, first, second);
    expect(matches).toEqual([]);
    expect(said).toEqual(["ambiguous:payout_match_ambiguous", "ambiguous:payout_match_ambiguous", "ambiguous:unlinked_money_line"]);
  });

  it("two walk-ins and two credits in one window are not paired off by order", async () => {
    const o = await newOwner();
    const at = moment();
    const [first, second] = [await walkIn(o, at), await walkIn(o, at + 100)];
    await credit(o, at + 10);
    await credit(o, at + 110);
    // The first credit can only be the first walk-in's; the second could be either, so the first walk-in has two readings.
    const { matches } = await read(o, first, second);
    expect(matches).toEqual([]);
  });

  it("another owner's credit, or another amount, is no match", async () => {
    const [o, other] = [await newOwner(), await newOwner()];
    const at = moment();
    const w = await walkIn(o, at);
    await credit(other, at + 5);
    await credit(o, at + 5, AMOUNT - 1);
    const mine = await read(o, w);
    expect(mine.matches).toEqual([]);
    expect(mine.codes).toEqual(["ambiguous:payout_missing", "ambiguous:unlinked_money_line"]);
    expect((await read(other)).codes).toEqual(["ambiguous:unlinked_money_line"]);
  });

  it("the credit must come at or after the debit, within the window, and both must be timed", async () => {
    for (const [gap, matched] of [
      [-1, false],
      [0, true],
      [WINDOW, true],
      [WINDOW + 1, false],
      [undefined, false],
    ] as const) {
      const o = await newOwner();
      const at = moment();
      const w = await walkIn(o, at);
      await credit(o, gap === undefined ? undefined : at + gap);
      const result = await read(o, w);
      expect(result.matches.length, String(gap)).toBe(matched ? 1 : 0);
      expect(result.codes, String(gap)).toEqual(matched ? [] : ["ambiguous:payout_missing", "ambiguous:unlinked_money_line"]);
    }
  });

  it("nothing is inferred for a walk-in whose own debit cannot be shown", async () => {
    const o = await newOwner();
    const at = moment();
    const w = await walkIn(o, at, { paymentTransactionId: undefined });
    await credit(o, at + 5);
    expect((await read(o, w)).matches).toEqual([]);
  });

  it("a walk-in with no debit to show still counts as a rival for a credit", async () => {
    const o = await newOwner();
    const at = moment();
    const shown = await walkIn(o, at);
    const unshown = await walkIn(o, at + 100, { paymentTransactionId: undefined });
    await credit(o, at + 200);
    const result = await read(o, shown, unshown);
    expect(result.matches).toEqual([]);
    expect(result.codes).toContain("ambiguous:payout_match_ambiguous");
  });

  it("the credit must not come before the walk-in was completed", async () => {
    const o = await newOwner();
    const at = moment();
    const w = await walkIn(o, at, { completedAt: new Date(at + 500) });
    await credit(o, at + 100);
    expect((await read(o, w)).matches).toEqual([]);
  });

  it("a credit named by a commission record is a recorded link, and is not offered to another walk-in", async () => {
    const o = await owner("commission");
    const at = moment();
    const named = await walkIn(o.id, at, { ownerEarnedPaise: AMOUNT });
    const line = await credit(o.id, at + 5, 9_000);
    await CommissionTransaction.collection.insertOne({
      ownerId: oid(o.id),
      subscriptionId: oid(o.subscriptionId),
      bookingId: oid(named.id),
      sessionKind: "walk_in",
      stationId: oid(o.stationId),
      driverId: oid(named.driverId),
      grossPaise: AMOUNT,
      commissionPercent: 10,
      originalCommissionPaise: 1000,
      commissionPaise: 1000,
      ownerNetPaise: 9000,
      refundedPaise: 0,
      status: "accrued",
      settlement: "retained",
      ownerWalletTransactionId: line,
      adjustments: [],
      createdAt: new Date(at),
    });
    const other = await walkIn(o.id, at + 50, { ownerEarnedPaise: 9_000 });
    const result = await read(o.id, named, other);
    expect(result.matches).toEqual([]);
    expect(result.codes).toEqual(["ambiguous:payout_missing"]);
    expect(result.findings[0]!.refs.walkInId).toBe(other.id);
  });

  it("the command line lists inferred matches apart from findings", async () => {
    await settled();
    const exec = promisify(execFile);
    const cli = (...args: string[]) =>
      exec("npx", ["tsx", "src/scripts/reconcile.ts", "--grace=0", ...args], { cwd: SERVER_DIR, env: { ...process.env, WALLET_MONGODB_URI: walletDatabase, MONGODB_URI: coreDatabase } }).then(
        (r) => r.stdout,
        (e: { stdout: string }) => e.stdout,
      );
    const text = await cli();
    expect(text).toContain("Inferred payout matches (not discrepancies and not proof");
    expect(text).toMatch(/Owner payouts tied to their session: \d+ by a recorded id or key, \d+ inferred, \d+ left ambiguous\./);
    const json = JSON.parse(await cli("--json")) as { inferredMatches: { walkInId: string }[]; findings: { refs: { walkInId?: string } }[] };
    expect(json.inferredMatches.length).toBeGreaterThan(0);
    const listed = new Set(json.inferredMatches.map((m) => m.walkInId));
    expect(json.findings.filter((f) => listed.has(f.refs.walkInId ?? ""))).toEqual([]);
    expect((JSON.parse(await cli("--json", "--confirmed-only")) as { inferredMatches: unknown[] }).inferredMatches).toEqual([]);
  }, 60_000);
});
