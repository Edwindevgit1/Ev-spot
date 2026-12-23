/*
 * The reconciliation report against a throwaway MongoDB. First: data made by the real app flows gives no finding at all.
 * Then: each kind of damage, seeded on top of it (several by breaking the app part-way, the way it really happens), is
 * reported with the right records and amounts. And the report writes nothing and reveals nothing personal.
 */
import { pool as bookingPool } from "../../config/db";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appWorld, DAY, FEE, PRICE } from "./testWorld";

const world = await appWorld("evspot_reconciliation_test");
const { mongoose, signedIn, ownerAccount, selection, owner, driver, book, bookedId, charged, paidBooking, walkInSession, lateCancellation, beforeKeyedCharges } = world;
const { Wallet, WalletTransaction, OwnerSubscription, SubscriptionPayment, RevenueEntry } = world.models;
const { BookingRepository } = await import("../../modules/booking/repositories/booking.repository");
const { WalletRepository } = await import("../../../../wallet-service/src/repositories/wallet.repository");
const { reconcile, commandEnv, PAYMENT_DIR } = await import("./testWorld");
const { payment, paymentDatabase, wallet } = await import("../core.setup");
type Finding = import("../../../../payment-service/src/services/reconciliation/report").Finding;
type Agent = import("../integration").Agent;

beforeAll(world.start);
afterEach(() => vi.restoreAllMocks());

/** Everything confirmed or not, as if nothing were recent. */
const run = () => reconcile(new Date(), 0);
/** The findings about one record. */
const about = async (id: string, grace = 0): Promise<Finding[]> => (await reconcile(new Date(), grace)).findings.filter((f) => Object.values(f.refs).flat().includes(id));
const codes = (findings: Finding[]) => findings.map((f) => `${f.severity}:${f.code}`).sort();
const lineOf = async (filter: object) => (await WalletTransaction.findOne(filter).lean())!;
/** A second copy of a history line, as a second charge or credit would leave: no request key, which the database keeps unique. */
async function copyLine(filter: object) {
  const { _id, requestKey: _key, ...line } = await lineOf(filter);
  await WalletTransaction.collection.insertOne(line);
}
/** The next call of the method never returns: the process died there. */
function dieAt(proto: object, method: string) {
  let reached!: () => void;
  const at = new Promise<void>((r) => (reached = r));
  vi.spyOn(proto as Record<string, (...a: unknown[]) => unknown>, method).mockImplementationOnce(() => (reached(), new Promise(() => {})));
  return at;
}
/** Sends a request that will hang at a dieAt, and carries on once it has got there. */
async function crash(proto: object, method: string, send: () => PromiseLike<unknown>) {
  const reached = dieAt(proto, method);
  void Promise.resolve(send()).catch(() => undefined);
  await reached;
  vi.restoreAllMocks();
}

describe("data made by the app agrees with itself", () => {
  it("bookings, walk-ins, refunds, kept fees, write-offs, plans, renewals and commission give no finding", async () => {
    const fixed = await owner();
    const commission = await owner("commission");
    const d = await driver();
    await paidBooking(d, fixed);
    await paidBooking(d, commission);
    const walk = await walkInSession(d, commission);
    await d.agent.post(`/walk-ins/${walk}/pay`).expect(200);
    await paidBooking(d, fixed);
    // Cancelled freely (with and without a client key), late and approved, late and rejected, rejected by the station.
    await d.agent
      .patch(`/bookings/${await bookedId(d, fixed)}/cancel`)
      .send({})
      .expect(200);
    await d.agent
      .patch(`/bookings/${await bookedId(d, fixed, { clientRequestId: "ledger-key-0000000001" })}/cancel`)
      .send({})
      .expect(200);
    await lateCancellation(d, fixed, "approve");
    await lateCancellation(d, commission, "reject");
    await fixed.agent
      .patch(`/owner/bookings/${await bookedId(d, fixed)}/reject`)
      .send({ reason: "Charger is down" })
      .expect(200);
    // A request refused after its fee was taken, then the same key used again and kept.
    const key = { clientRequestId: "ledger-key-0000000002" };
    vi.spyOn(BookingRepository.prototype, "create").mockRejectedValueOnce(Object.assign(new Error("E11000"), { code: 11000, keyPattern: { stationId: 1 } }));
    expect((await book(d, fixed, key)).status).toBe(409);
    vi.restoreAllMocks();
    await bookedId(d, fixed, key);
    // Written off: a booking (its fee goes to the station) and a walk-in (no money).
    await world.admin.agent
      .patch(`/admin/bookings/${await charged(d, commission)}/write-off`)
      .send({ reason: "driver unreachable for weeks" })
      .expect(200);
    await world.admin.agent
      .patch(`/admin/walk-ins/${await walkInSession(d, fixed)}/write-off`)
      .send({ reason: "driver unreachable for weeks" })
      .expect(200);
    // Still owed by the driver, still in progress: nothing has moved that should not have.
    await charged(d, fixed);
    await bookedId(d, fixed);
    // A renewal, a selection abandoned and a plan cancelled.
    await OwnerSubscription.updateOne({ _id: fixed.subscriptionId }, { expiryDate: new Date(Date.now() + DAY) });
    await SubscriptionPayment.updateOne({ subscriptionId: fixed.subscriptionId }, { periodStart: new Date(Date.now() - 29 * DAY), periodEnd: new Date(Date.now() + DAY) });
    await fixed.agent.post("/owner/subscription/fixed/renew/wallet").expect(201);
    await commission.agent.post("/owner/subscription/cancel").expect(200);
    await selection(commission.agent, "fixed");

    const report = await run();
    expect(report.findings).toEqual([]);
    expect(report.totals).toEqual({ confirmed: 0, ambiguous: 0 });
    expect(report.scanned.bookings).toBeGreaterThanOrEqual(11);
  });
});

describe("wallet balances against their history", () => {
  it("a balance that the history does not add up to, by how much and which way", async () => {
    const d = await driver();
    await Wallet.updateOne({ userId: d.id }, { $inc: { balancePaise: -FEE } });
    expect(await about(d.id)).toMatchObject([{ code: "balance_mismatch", severity: "confirmed", expectedPaise: 100_000, actualPaise: 97_000, amountPaise: FEE }]);
  });

  it("the same while the wallet has just changed is only ambiguous", async () => {
    const d = await driver();
    await Wallet.updateOne({ userId: d.id }, { $inc: { balancePaise: 500 } });
    expect(codes(await about(d.id, 15 * 60_000))).toEqual(["ambiguous:balance_mismatch"]);
  });

  it("history for a wallet that is gone", async () => {
    const d = await driver();
    await Wallet.deleteOne({ userId: d.id });
    expect(codes(await about(d.id))).toEqual(["confirmed:history_without_wallet"]);
  });

  it("a top-up that died before its history line", async () => {
    const d = await driver();
    await crash(WalletRepository.prototype, "record", () => d.agent.post("/wallet/topup").send({ amountRupees: 100 }).then());
    expect(await about(d.id)).toMatchObject([{ code: "balance_mismatch", severity: "confirmed", amountPaise: 10_000 }]);
  });

  it("a fee taken whose line is still to be written is ambiguous, and so is the difference it explains", async () => {
    const o = await owner();
    const d = await driver();
    await crash(WalletRepository.prototype, "recordOnce", () => book(d, o, { clientRequestId: "ledger-key-0000000003" }));
    expect(codes(await about(d.id))).toEqual(["ambiguous:balance_mismatch", "ambiguous:booking_fee_line_missing"]);
  });
});

describe("plan payments", () => {
  const payFor = (o: { agent: Agent }, subscriptionId: string) => o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId }).then();
  async function pending() {
    const o = await ownerAccount();
    return { ...o, subscriptionId: await selection(o.agent, "fixed") };
  }
  /** A selection that was paid for as the older code did it, to be damaged the ways that code could leave it. */
  async function paidBefore() {
    const o = await pending();
    await payFor(o, o.subscriptionId);
    await beforeKeyedCharges(o.id);
    return o;
  }
  const backToPending = (id: string) =>
    OwnerSubscription.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { status: "pending", paymentStatus: "unpaid" }, $unset: { startDate: 1, expiryDate: 1 } });

  it("simultaneous requests for one month charge it once, and leave nothing to report", async () => {
    const o = await pending();
    await Promise.all(Array.from({ length: 3 }, () => payFor(o, o.subscriptionId)));
    expect(await SubscriptionPayment.countDocuments({ ownerId: o.id, status: "paid" })).toBe(1);
    expect(await about(o.id)).toEqual([]);
  });

  it("one month charged twice, as the older code allowed", async () => {
    const o = await paidBefore();
    const first = (await SubscriptionPayment.collection.findOne({ subscriptionId: new mongoose.Types.ObjectId(o.subscriptionId) }))!;
    const second = new mongoose.Types.ObjectId();
    await SubscriptionPayment.collection.insertOne({ ...first, _id: second, providerOrderId: `wallet_${second.toString()}`, providerPaymentId: `wallet_${second.toString()}` });
    const line = await lineOf({ userId: o.id, type: "subscription" });
    await WalletTransaction.create({ userId: o.id, type: "subscription", direction: "debit", amountPaise: PRICE, balanceAfterPaise: line.balanceAfterPaise - PRICE, note: line.note });
    await Wallet.updateOne({ userId: o.id }, { $inc: { balancePaise: -PRICE } });
    const found = (await about(o.id)).filter((f) => f.check === "duplicate_subscription_charge");
    expect(found).toMatchObject([{ code: "period_paid_more_than_once", severity: "confirmed", amountPaise: PRICE, refs: { userId: o.id, subscriptionId: o.subscriptionId } }]);
    expect(found[0]!.refs.paymentIds).toHaveLength(2);
  });

  it("charged, with no payment record", async () => {
    const o = await paidBefore();
    await RevenueEntry.deleteMany({ ownerId: o.id });
    await SubscriptionPayment.deleteMany({ ownerId: o.id });
    await backToPending(o.subscriptionId);
    expect(await about(o.id)).toMatchObject([
      { code: "wallet_charge_without_payment", severity: "confirmed", amountPaise: PRICE, refs: { userId: o.id, lineIds: [expect.any(String)], paymentIds: [] } },
    ]);
  });

  it("charged, the payment record never settled", async () => {
    const o = await paidBefore();
    await RevenueEntry.deleteMany({ ownerId: o.id });
    await SubscriptionPayment.collection.updateOne(
      { subscriptionId: new mongoose.Types.ObjectId(o.subscriptionId) },
      { $set: { status: "created" }, $unset: { providerPaymentId: 1, paidAt: 1, periodStart: 1, periodEnd: 1 } },
    );
    await backToPending(o.subscriptionId);
    expect(await about(o.id)).toMatchObject([{ code: "wallet_payment_never_settled", severity: "confirmed", amountPaise: PRICE }]);
    expect(codes(await about(o.id, 15 * 60_000))).toEqual(["ambiguous:wallet_payment_never_settled"]);
  });

  it("paid, the plan never activated", async () => {
    const o = await paidBefore();
    await RevenueEntry.deleteMany({ ownerId: o.id });
    await backToPending(o.subscriptionId);
    expect(codes(await about(o.id))).toEqual(["confirmed:paid_never_activated", "confirmed:revenue_entry_missing"]);
  });

  it("a paid renewal that did not extend the plan", async () => {
    const o = await pending();
    await payFor(o, o.subscriptionId);
    const expiry = new Date(Date.now() + DAY);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: expiry });
    await SubscriptionPayment.updateOne({ subscriptionId: o.subscriptionId }, { periodStart: new Date(Date.now() - 29 * DAY), periodEnd: expiry });
    await o.agent.post("/owner/subscription/fixed/renew/wallet").expect(201);
    await beforeKeyedCharges(o.id);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: expiry });
    await RevenueEntry.deleteOne({ paymentId: (await SubscriptionPayment.findOne({ subscriptionId: o.subscriptionId, kind: "renewal" }))!._id });
    expect(codes(await about(o.id))).toEqual(["confirmed:paid_renewal_not_applied", "confirmed:revenue_entry_missing"]);
  });

  it("a fixed plan running with no payment, and one running past what was paid", async () => {
    const free = await signedIn({ role: "owner" }); // the test fixture activates a plan without paying
    expect(await about(free.account.id)).toMatchObject([{ code: "activated_without_payment", severity: "confirmed", amountPaise: PRICE }]);
    const o = await pending();
    await payFor(o, o.subscriptionId);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: new Date(Date.now() + 90 * DAY) });
    expect(codes(await about(o.id))).toEqual(["confirmed:runs_beyond_paid_time"]);
  });

  it("a commission plan with no acceptance, a wallet payment with no charge, and revenue with no payment", async () => {
    const o = await owner("commission");
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { $unset: { agreementAcceptedAt: 1 } });
    expect(codes(await about(o.id))).toEqual(["confirmed:commission_without_acceptance"]);

    const p = await owner();
    await beforeKeyedCharges(p.id);
    const line = await lineOf({ userId: p.id, type: "subscription" });
    await WalletTransaction.deleteOne({ _id: line._id });
    expect(codes(await about(p.id))).toEqual(["confirmed:balance_mismatch", "confirmed:wallet_payment_without_charge"]);
    const payment = (await SubscriptionPayment.findOne({ ownerId: p.id }))!;
    await SubscriptionPayment.updateOne({ _id: payment._id }, { status: "failed" });
    expect(codes(await about(payment._id.toString()))).toContain("confirmed:revenue_without_paid_payment");
    expect(await RevenueEntry.countDocuments({ paymentId: payment._id })).toBe(1);
  });
});

describe("booking, energy, refund and payout records", () => {
  async function paid() {
    const o = await owner();
    const d = await driver();
    const id = await paidBooking(d, o);
    return { o, d, id };
  }

  it("a missing energy debit", async () => {
    const { d, id } = await paid();
    await WalletTransaction.deleteOne({ userId: d.id, requestKey: `energy:${id}#debit` });
    const found = await about(id);
    expect(codes(found)).toEqual(["confirmed:energy_charge_missing", "confirmed:referenced_line_missing"]);
    expect(found.find((f) => f.code === "energy_charge_missing")).toMatchObject({ expectedPaise: 12_000, actualPaise: 0 });
    expect((await about(d.id)).map((f) => f.code)).toContain("balance_mismatch");
  });

  it("a second energy debit", async () => {
    const { d, id } = await paid();
    const { _id, ...line } = await lineOf({ userId: d.id, requestKey: `energy:${id}#debit` });
    await WalletTransaction.collection.insertOne({ ...line, requestKey: `legacy-${id}`, bookingId: new mongoose.Types.ObjectId(id) });
    expect((await about(id)).filter((f) => f.code === "energy_charge_duplicated")).toMatchObject([{ severity: "confirmed", amountPaise: 12_000 }]);
  });

  it("a booking fee charged twice, and a fee line that is missing", async () => {
    const { d, id } = await paid();
    const fee = { userId: d.id, type: "booking" as const, bookingId: id, amountPaise: FEE };
    await copyLine(fee);
    expect((await about(id)).map((f) => f.code)).toEqual(["booking_charge_duplicated"]);
    await WalletTransaction.deleteMany(fee);
    expect((await about(id)).map((f) => f.code).sort()).toEqual(["booking_charge_missing", "booking_fee_line_missing", "referenced_line_missing"]);
  });

  it("a hidden double fee (the balance moved twice, one line) shows as a balance difference", async () => {
    const { d } = await paid();
    await Wallet.updateOne({ userId: d.id }, { $inc: { balancePaise: -FEE } });
    expect(await about(d.id)).toMatchObject([{ code: "balance_mismatch", severity: "confirmed", amountPaise: FEE }]);
  });

  it("a refund that is missing, one made twice, and one still owed", async () => {
    const o = await owner();
    const d = await driver();
    const id = await bookedId(d, o);
    await d.agent.patch(`/bookings/${id}/cancel`).send({}).expect(200);
    const refund = { userId: d.id, type: "refund" as const, bookingId: id };
    await copyLine(refund);
    expect((await about(id)).map((f) => f.code)).toEqual(["booking_refund_duplicated"]);
    await WalletTransaction.deleteMany(refund);
    expect(codes((await about(id)).filter((f) => f.code === "booking_refund_missing"))).toEqual(["confirmed:booking_refund_missing"]);

    const owed = await bookedId(d, o);
    await crash(WalletRepository.prototype, "creditEnergyOnce", () => d.agent.patch(`/bookings/${owed}/cancel`).send({}).then());
    expect(codes(await about(owed))).toEqual(["ambiguous:booking_refund_missing"]);
  });

  it("a payout missing, duplicated, for the wrong amount, and still pending", async () => {
    const { o, id } = await paid();
    const earning = { userId: o.id, requestKey: `energy:${id}#earn` };
    await copyLine(earning);
    expect((await about(id)).map((f) => f.code)).toEqual(["payout_duplicated"]);
    await WalletTransaction.deleteOne({ userId: o.id, bookingId: id, requestKey: { $exists: false } });
    await WalletTransaction.updateOne(earning, { amountPaise: 100 });
    expect(await about(id)).toMatchObject([{ code: "payout_amount_mismatch", expectedPaise: 12_000 + FEE, actualPaise: 100 }]);
    await WalletTransaction.deleteOne(earning);
    expect((await about(id)).filter((f) => f.code === "payout_missing")).toMatchObject([{ severity: "confirmed", expectedPaise: 12_000 + FEE, actualPaise: 0 }]);

    const second = await paid();
    const unpaid = await charged(second.d, second.o);
    await crash(WalletRepository.prototype, "creditEnergyOnce", () => second.d.agent.patch(`/bookings/${unpaid}/pay`).then());
    expect(codes(await about(unpaid))).toEqual(["ambiguous:payout_pending"]);
  });

  it("a fee taken for a booking that does not exist, and a line for a session that does not exist", async () => {
    const d = await driver();
    const ghost = new mongoose.Types.ObjectId();
    await WalletTransaction.create({ userId: d.id, type: "booking", direction: "debit", amountPaise: FEE, balanceAfterPaise: 0, note: "Booking fee", bookingId: ghost });
    expect(await about(ghost.toString())).toMatchObject([{ code: "charge_without_booking", severity: "confirmed", amountPaise: FEE }]);
    await WalletTransaction.create({
      userId: d.id,
      type: "booking",
      direction: "debit",
      amountPaise: 700,
      balanceAfterPaise: 0,
      note: "Energy used",
      requestKey: `energy:${new mongoose.Types.ObjectId()}#debit`,
    });
    expect((await about(d.id)).map((f) => f.code)).toContain("line_for_missing_session");
  });
});

describe("lines and records that nothing explains", () => {
  const line = { balanceAfterPaise: 0, note: "Old line" };

  it("an extra walk-in charge or earning with no reference is ambiguous", async () => {
    const d = await driver();
    await WalletTransaction.create({ ...line, userId: d.id, type: "booking", direction: "debit", amountPaise: 12_000 });
    expect((await about(d.id)).filter((f) => f.code === "unlinked_money_line")).toMatchObject([{ severity: "ambiguous", amountPaise: 12_000 }]);
  });

  it("credit on a booking to someone else, earnings and commission for bookings that do not exist, and a lost commission record", async () => {
    const o = await owner("commission");
    const d = await driver();
    const id = await paidBooking(d, o);
    const other = await driver();
    await WalletTransaction.create({ ...line, userId: other.id, type: "earning", direction: "credit", amountPaise: 900, bookingId: id });
    expect(await about(other.id)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "unexplained_booking_line", severity: "confirmed", amountPaise: 900 })]));

    const ghost = new mongoose.Types.ObjectId();
    await WalletTransaction.create({ ...line, userId: other.id, type: "earning", direction: "credit", amountPaise: 800, bookingId: ghost });
    expect((await about(ghost.toString())).map((f) => f.code)).toEqual(["payout_without_session"]);

    const commissions = payment.connection.db!.collection("commission_transactions");
    const record = (await commissions.findOne({ bookingId: new mongoose.Types.ObjectId(id) }))!;
    await commissions.deleteOne({ _id: record._id });
    expect((await about(id)).map((f) => f.code)).toContain("commission_record_missing");
    const stray = new mongoose.Types.ObjectId();
    await commissions.insertOne({ ...record, _id: new mongoose.Types.ObjectId(), bookingId: stray });
    expect((await about(stray.toString())).map((f) => f.code)).toEqual(["commission_without_session"]);
  });
});

describe("the report itself", () => {
  /** The databases it reads, each through its owner: this service's, the wallet's, the payment and the subscription service's. */
  const databases = () => [payment.connection.db!] as NonNullable<typeof mongoose.connection.db>[];
  type Db = ReturnType<typeof databases>[number];
  const snapshot = async (db: Db) => {
    const names = (await db.listCollections().toArray())
      .map((c) => c.name)
      .filter((n) => n !== "system.profile")
      .sort();
    return JSON.stringify(await Promise.all(names.map(async (n) => [n, await db.collection(n).find().sort({ _id: 1 }).toArray(), await db.collection(n).indexes()])));
  };

  /** The bookings, the wallet and the plans are PostgreSQL: a row written again, even unchanged, gets a new xmin. */
  const rowSnapshot = async () => {
    const read = async (pool: { query: (sql: string) => Promise<{ rows: unknown[] }> }, tables: string[]) =>
      Promise.all(
        [...tables.map((t) => `SELECT xmin::text, * FROM ${t} ORDER BY id`), "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"].map(async (sql) => (await pool.query(sql)).rows),
      );
    return JSON.stringify([
      await read(bookingPool(), ["bookings", "booking_requests", "walk_in_sessions"]),
      await read(wallet.pool(), ["wallets", "wallet_transactions"]),
      await read(payment.subscriptions.pool(), ["subscription_plans", "owner_subscriptions"]),
    ]);
  };

  it("only reads: every record and index is as it was, and no database saw a write", async () => {
    const rowsBefore = await rowSnapshot();
    const before = await Promise.all(databases().map(snapshot));
    for (const db of databases()) await db.command({ profile: 2 });
    const since = new Date();
    const report = await run();
    for (const db of databases()) await db.command({ profile: 0 });
    expect(report.totals.confirmed).toBeGreaterThan(10); // over plenty of damage
    expect(await rowSnapshot()).toBe(rowsBefore);
    for (const [i, db] of databases().entries()) {
      const operations = await db
        .collection("system.profile")
        .find({ ts: { $gte: since } })
        .toArray();
      const seen = new Set(operations.map((o) => (o.op === "command" ? Object.keys(o.command)[0] : o.op)));
      expect([...seen].filter((op) => !["query", "getmore", "profile", "killcursors"].includes(op!))).toEqual([]);
      expect(seen.has("query")).toBe(true);
      expect(await snapshot(db)).toBe(before[i]);
      await db.collection("system.profile").drop();
    }
  });

  it("names records and amounts only", async () => {
    const report = await run();
    const text = JSON.stringify(report);
    for (const secret of ["@example.test", "Ledger Hub", "KL-07-LG", "ledger-key", "order_", "pay_", "energy:", "closure:", "Booking fee", "mongodb://", "passwordHash"])
      expect(text, secret).not.toContain(secret);
    expect(text).not.toMatch(/wallet_[0-9a-f]{24}/); // a payment's provider reference
    const allowed = ["check", "code", "severity", "refs", "amountPaise", "expectedPaise", "actualPaise", "detail"];
    for (const f of report.findings) expect(Object.keys(f).filter((k) => !allowed.includes(k))).toEqual([]);
  });

  it("runs from the command line: exit 2 on confirmed findings, and a failure does not print the address", async () => {
    const exec = promisify(execFile);
    const env = await commandEnv(paymentDatabase);
    const cli = (uri: string, ...args: string[]) =>
      exec("npx", ["tsx", "src/scripts/reconcile.ts", ...args], { cwd: PAYMENT_DIR, env: { ...env, MONGODB_URI: uri } }).then(
        (r) => ({ code: 0, out: r.stdout + r.stderr, stdout: r.stdout }),
        (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout + e.stderr, stdout: e.stdout }),
      );
    const text = await cli(paymentDatabase, "--grace=0");
    expect(text.code).toBe(2);
    expect(text.out).toMatch(/\d+ confirmed, \d+ ambiguous\./);
    const json = await cli(paymentDatabase, "--grace=0", "--json", "--confirmed-only");
    const parsed = JSON.parse(json.stdout) as { findings: Finding[] };
    expect(parsed.findings.every((f) => f.severity === "confirmed")).toBe(true);
    const failed = await cli("mongodb://someone:s3cret@127.0.0.1:1/x?serverSelectionTimeoutMS=300");
    expect(failed.code).toBe(1);
    expect(failed.out).not.toContain("s3cret");
  }, 60_000);
});
