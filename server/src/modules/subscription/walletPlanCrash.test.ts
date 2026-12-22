/*
 * The real server is killed with SIGKILL after each write of a wallet plan payment, started again, and the database is
 * checked: one debit, one activation and one revenue line, or the money back exactly once. See src/test/crashServer.ts.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { createServer } from "node:net";
import { assertTestDatabase } from "../../test/testDatabase.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startTestWallet } from "../../test/wallet.js";
import type { WalletLine } from "../../test/wallet.js";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_wallet_crash_test";
const DB = process.env.MONGODB_URI;
// This file drops its database, and hands it to a server it starts.
assertTestDatabase(DB);
const SECRET = "crash-test-secret-crash-test-secret-123";
const GATEWAY_SECRET = "crash-test-gateway-secret";
process.env.JWT_ACCESS_SECRET = SECRET;

const { User } = await import("../auth/models/user/user.model.js");
const { SubscriptionPlan, OwnerSubscription, SubscriptionPayment, RevenueEntry, GatewayCaptureReview } = await import("./models/subscription.model.js");
// The wallet service stays up while the server is killed, as it would.
const wallet = await startTestWallet();
const { Wallet, WalletTransaction } = wallet;
const { accessTokenFor } = await import("../../test/tokens.js");

const SERVER_DIR = fileURLToPath(new URL("../../..", import.meta.url));
const PRICE = 50_000;
const START = 200_000;
const DAY = 24 * 60 * 60 * 1000;
const oid = (id: string) => new mongoose.Types.ObjectId(id);

interface Server {
  child: ChildProcess;
  base: string;
  output: () => string;
  dead: Promise<NodeJS.Signals | null>;
}
const running = new Set<ChildProcess>();
/** Whether nothing on this host address holds the port. */
const bindable = (port: number, host: string) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer()
      .once("error", () => resolve(false))
      .listen(port, host, () => probe.close(() => resolve(true)));
  });
/**
 * A port from below the range the system hands out, so that no other test file can be given it between here and the server
 * taking it. A listener on 127.0.0.1 alone can share a port with one on every address, and would then answer our requests.
 */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    if ((await bindable(port, "127.0.0.1")) && (await bindable(port, "::"))) return port;
  }
}

async function startServer(options: { crashAt?: string; sweepMs?: number } = {}): Promise<Server> {
  const port = await freePort();
  // Node itself, not the tsx command: that runs the server in a second process, which would hide the signal and outlive a kill.
  const child = spawn(process.execPath, ["--import", "tsx", "src/test/crashServer.ts"], {
    cwd: SERVER_DIR,
    env: {
      PATH: process.env.PATH,
      DOTENV_CONFIG_PATH: "/dev/null",
      NODE_ENV: "test",
      PORT: String(port),
      MONGODB_URI: DB,
      JWT_ACCESS_SECRET: SECRET,
      PAYMENTS_SIMULATED: "true",
      PAYMENT_GATEWAY_SECRET: GATEWAY_SECRET,
      ORPHAN_SWEEP_INTERVAL_MS: String(options.sweepMs ?? 0),
      WALLET_SERVICE_URL: wallet.url,
      LOG_LEVEL: "info",
      // "refundCredited" is inside the wallet service, so it is made from here (see dieInTheWallet).
      ...(options.crashAt && options.crashAt !== "refundCredited" ? { CRASH_AT: options.crashAt } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.add(child);
  let output = "";
  child.stdout!.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr!.on("data", (d: Buffer) => (output += d.toString()));
  if (options.crashAt === "refundCredited") dieInTheWallet(child, () => (output += `\nCRASH refundCredited\n`));
  const dead = new Promise<NodeJS.Signals | null>((r) => child.once("exit", (_c, signal) => (running.delete(child), r(signal))));
  const deadline = Date.now() + 20_000;
  while (!output.includes("listening on")) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Server did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { child, base: `http://127.0.0.1:${port}`, output: () => output, dead };
}
/**
 * The one crash point inside the wallet service: a refund credited, its history line not yet written. Both stop there: the
 * server is killed, and the wallet's operation fails instead of going on.
 */
function dieInTheWallet(child: ChildProcess, note: () => void): void {
  const repository = Object.getPrototypeOf(wallet.repository) as { creditEnergyOnce: (...args: unknown[]) => Promise<unknown> };
  const original = repository.creditEnergyOnce;
  const spy = vi.spyOn(repository, "creditEnergyOnce").mockImplementation(async function (this: unknown, ...args: unknown[]) {
    const result = await original.apply(this, args);
    if (!String(args[2]).endsWith("#refund")) return result;
    spy.mockRestore();
    note();
    child.kill("SIGKILL");
    throw new Error("the wallet service stopped here");
  });
  // Never left behind for another server, even when this one stopped before reaching the point.
  child.once("exit", () => spy.mockRestore());
}
const stop = async (s: Server) => {
  s.child.kill("SIGKILL");
  await s.dead;
};
/** The server died by its own SIGKILL at the point asked for. */
async function expectKilled(s: Server, at: string) {
  expect(await s.dead, s.output()).toBe("SIGKILL");
  expect(s.output()).toContain(`CRASH ${at}`);
}

beforeAll(async () => {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  await SubscriptionPlan.create([
    { planType: "fixed", enabled: true, monthlyAmountPaise: PRICE, version: 1 },
    { planType: "commission", enabled: true, commissionPercent: 10, version: 1 },
  ]);
});
afterEach(() => running.forEach((c) => c.kill("SIGKILL")));
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await wallet.stop();
});

interface Owner {
  id: string;
  subscriptionId: string;
  oldId: string;
  kind: "initial" | "renewal";
}
/** For a failure message: what the last request was told. */
let lastAnswer = "";
const call = async (s: Server, o: { id: string }, path: string, body: unknown = {}) =>
  await fetch(s.base + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ev_${o.id}_access=${accessTokenFor(o.id, "owner")}`, "x-session-role": o.id },
    body: JSON.stringify(body),
  }).then(async (r) => {
    lastAnswer = `${path} -> ${r.status} ${(await r.text()).slice(0, 300)}`;
    return r.status;
  });
/** The request that pays; "died" when the server was killed under it. */
const pay = async (s: Server, o: Owner) =>
  await call(s, o, o.kind === "initial" ? "/owner/subscription/fixed/pay/wallet" : "/owner/subscription/fixed/renew/wallet", o.kind === "initial" ? { subscriptionId: o.subscriptionId } : {}).catch(
    () => "died" as const,
  );

let n = 0;
/**
 * An owner about to pay. For "initial" they are on a commission plan and have selected the fixed one, so that the switch is
 * part of what can be interrupted. For "renewal" their paid month is in its last days.
 */
async function newOwner(kind: "initial" | "renewal"): Promise<Owner> {
  n += 1;
  const user = await User.create({
    name: `Owner ${n}`,
    email: `crash${n}@example.test`.repeat(20),
    role: "owner",
    ownerStatus: "approved",
    phone: "9876543210",
    emailVerified: true,
  });
  await Wallet.create({ userId: user._id, balancePaise: START });
  await WalletTransaction.create({ userId: user._id, type: "topup", direction: "credit", amountPaise: START, balanceAfterPaise: START, note: "Test money" });
  const base = { ownerId: user._id, pricing: { planVersion: 1, monthlyAmountPaise: PRICE, commissionPercent: 10 } };
  const old =
    kind === "initial"
      ? await OwnerSubscription.create({ ...base, planType: "commission", status: "active", paymentStatus: "not_required", startDate: new Date() })
      : await OwnerSubscription.create({ ...base, planType: "fixed", status: "active", paymentStatus: "paid", startDate: new Date(Date.now() - 28 * DAY), expiryDate: new Date(Date.now() + 2 * DAY) });
  const target = kind === "initial" ? await OwnerSubscription.create({ ...base, planType: "fixed", status: "pending", paymentStatus: "unpaid" }) : old;
  return { id: user._id.toString(), subscriptionId: target._id.toString(), oldId: old._id.toString(), kind };
}

async function state(o: Owner) {
  const userId = oid(o.id);
  const lines: WalletLine[] = await WalletTransaction.find({ userId });
  const sub = (await OwnerSubscription.findById(o.subscriptionId))!;
  const old = (await OwnerSubscription.findById(o.oldId))!;
  return {
    balance: (await Wallet.findOne({ userId }))!.balancePaise,
    debits: lines.filter((l) => l.type === "subscription").length,
    refunds: lines.filter((l) => l.type === "refund").length,
    payments: (await SubscriptionPayment.find({ ownerId: userId }).sort({ createdAt: 1, _id: 1 })).map((p) => p.status),
    revenue: await RevenueEntry.countDocuments({ ownerId: userId }),
    applied: sub.appliedPayments?.length ?? 0,
    plan: sub.status,
    ...(o.kind === "initial" ? { previous: old.status } : {}),
  };
}
const oneOfEach = (o: Owner) => ({ balance: START - PRICE, debits: 1, refunds: 0, payments: ["paid"], revenue: 1, applied: 1, plan: "active", ...(o.kind === "initial" ? { previous: "ended" } : {}) });
/** Stands in for the minute the sweep waits before it looks at a payment. */
const age = () => SubscriptionPayment.collection.updateMany({ status: "created" }, { $set: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 8_000): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!ok(value) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    value = await read();
  }
  return value;
}
/** Starts a server with the sweep on and waits until nothing of this owner is left open. */
async function sweepRestart(o: Owner) {
  await age();
  const server = await startServer({ sweepMs: 150 });
  await until(
    () => state(o),
    (s) => !s.payments.includes("created"),
  );
  // A few more passes: finishing must not happen twice.
  await new Promise((r) => setTimeout(r, 450));
  await stop(server);
}
/** Starts a server, sweep off, and lets the owner ask again. */
async function retryRestart(o: Owner) {
  const server = await startServer();
  const status = await pay(server, o);
  await stop(server);
  return status;
}

const INITIAL = ["record", "debit", "history", "previousEnded", "applied", "revenue", "paid", "settled"];
const RENEWAL = ["record", "debit", "history", "applied", "revenue", "paid", "settled"];
const cases = [...INITIAL.map((at) => ["initial", at] as const), ...RENEWAL.map((at) => ["renewal", at] as const)];

async function killAt(kind: "initial" | "renewal", at: string) {
  const o = await newOwner(kind);
  const server = await startServer({ crashAt: at });
  expect(await pay(server, o)).toBe("died");
  await expectKilled(server, at);
  return o;
}
const finished = (at: string) => at === "paid" || at === "settled";

describe("process killed during a wallet plan payment, then restarted with the sweep", { timeout: 60_000 }, () => {
  it.each(cases)("%s, after '%s'", async (kind, at) => {
    const o = await killAt(kind, at);
    await sweepRestart(o);
    if (at !== "record") return expect(await state(o)).toEqual(oneOfEach(o));
    // Nothing had been taken, so the sweep gives the attempt up; the owner pays again.
    expect(await state(o)).toMatchObject({ balance: START, debits: 0, payments: ["failed"], revenue: 0, applied: 0 });
    expect(await retryRestart(o)).toBe(201);
    expect(await state(o)).toEqual({ ...oneOfEach(o), payments: ["failed", "paid"] });
  });
});

describe("process killed during a wallet plan payment, then restarted with the sweep off: the owner asks again", { timeout: 60_000 }, () => {
  it.each(cases)("%s, after '%s'", async (kind, at) => {
    const o = await killAt(kind, at);
    const status = await retryRestart(o);
    expect(status, lastAnswer).toBe(finished(at) ? 409 : 201);
    expect(await state(o)).toEqual(oneOfEach(o));
  });
});

describe("killed while finishing", { timeout: 60_000 }, () => {
  it.each(["initial", "renewal"] as const)("the sweep itself is killed after every write in turn (%s)", async (kind) => {
    const o = await killAt(kind, "debit");
    for (const at of ["history", "applied", "revenue", "paid"]) {
      await age();
      const server = await startServer({ crashAt: at, sweepMs: 150 });
      await expectKilled(server, at);
    }
    await sweepRestart(o);
    expect(await state(o)).toEqual(oneOfEach(o));
  });

  const returned = { balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, applied: 0, plan: "ended" };
  it.each(["refused", "refundCredited", "refundLine", "failed"])("cancelled after the debit, then killed during the return, after '%s'", async (at) => {
    const o = await killAt("initial", "history");
    const server = await startServer({ crashAt: at });
    await call(server, o, "/owner/subscription/cancel").catch(() => "died");
    await expectKilled(server, at);
    if (at !== "failed") await sweepRestart(o);
    expect(await state(o)).toMatchObject(returned);
  });

  it.each(["sweep", "retry"] as const)("killed between blocking the debit and closing the record, then recovered by %s", async (by) => {
    const o = await killAt("initial", "record");
    await age();
    await expectKilled(await startServer({ crashAt: "fenced", sweepMs: 150 }), "fenced");
    expect((await state(o)).payments).toEqual(["created"]);
    if (by === "sweep") await sweepRestart(o);
    // The blocked record can never be charged: the request closes it, and the one after it pays.
    else expect(await retryRestart(o)).toBe(409);
    expect(await state(o)).toMatchObject({ balance: START, debits: 0, payments: ["failed"] });
    expect(await retryRestart(o)).toBe(201);
    expect(await state(o)).toEqual({ ...oneOfEach(o), payments: ["failed", "paid"] });
  });

  it("killed after the old plan was ended, then cancelled: the old plan comes back with the money", async () => {
    const o = await killAt("initial", "previousEnded");
    const server = await startServer();
    expect(await call(server, o, "/owner/subscription/cancel")).toBe(200);
    await stop(server);
    expect(await state(o)).toMatchObject({ balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, plan: "ended", previous: "active" });
  });
});

describe("ORPHAN_SWEEP_INTERVAL_MS=0", { timeout: 60_000 }, () => {
  it("nothing is recovered by itself, however long it waits; the owner asking again is what finishes it", async () => {
    const o = await killAt("renewal", "applied");
    await age();
    const server = await startServer({ sweepMs: 0 });
    await new Promise((r) => setTimeout(r, 1_500));
    expect(await state(o)).toMatchObject({ balance: START - PRICE, payments: ["created"], revenue: 0, applied: 1 });
    expect(await pay(server, o)).toBe(201);
    await stop(server);
    expect(await state(o)).toEqual(oneOfEach(o));
  });

  it("a blocked owner cannot ask again, so the money stays taken until the sweep is on", async () => {
    const o = await killAt("initial", "debit");
    await User.updateOne({ _id: o.id }, { blocked: true });
    expect([401, 403]).toContain(await retryRestart(o));
    expect(await state(o)).toMatchObject({ balance: START - PRICE, payments: ["created"], applied: 0, plan: "pending" });
    await sweepRestart(o);
    expect(await state(o)).toEqual(oneOfEach(o));
  });
});

/* ------------------------------------------------------------------ gateway captures */

/** The gateway's server-to-server report of a capture; "died" when the server was killed under it. */
async function report(s: Server, paymentId: string, providerPaymentId = `pay_${paymentId}`) {
  const order = (await SubscriptionPayment.findById(paymentId))!.providerOrderId;
  const body = JSON.stringify({ event: "payment.captured", orderId: order, paymentId: providerPaymentId, amount: PRICE, currency: "INR" });
  const signature = createHmac("sha256", GATEWAY_SECRET).update(body).digest("hex");
  return await fetch(`${s.base}/webhooks/payments`, { method: "POST", headers: { "content-type": "application/json", "x-signature": signature }, body })
    .then((r) => r.status)
    .catch(() => "died" as const);
}
/** An owner with a gateway order open for the month, and, if asked, the month then paid from the wallet. */
async function withOrder(kind: "initial" | "renewal", walletPaid = false) {
  const o = await newOwner(kind);
  const server = await startServer();
  const path = kind === "initial" ? "/owner/subscription/fixed/pay" : "/owner/subscription/fixed/renew";
  expect(await call(server, o, path, kind === "initial" ? { subscriptionId: o.subscriptionId } : {})).toBe(201);
  const orderId = (await SubscriptionPayment.findOne({ ownerId: o.id }))!._id.toString();
  if (walletPaid) expect(await pay(server, o)).toBe(201);
  await stop(server);
  return { ...o, orderId };
}
type Ordered = Awaited<ReturnType<typeof withOrder>>;
/** Dies under the gateway's report at the point asked for. */
async function reportKilledAt(o: Ordered, at: string, providerPaymentId?: string) {
  const server = await startServer({ crashAt: at });
  expect(await report(server, o.orderId, providerPaymentId)).toBe("died");
  await expectKilled(server, at);
}
/** Recovery: by the sweep alone, or with the sweep off by the gateway repeating its call. */
async function recoverBy(o: Ordered, how: "sweep" | "redelivery", providerPaymentId?: string) {
  if (how === "sweep") {
    await age();
    await SubscriptionPayment.collection.updateMany({ ownerId: oid(o.id) }, { $set: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
    const server = await startServer({ sweepMs: 150 });
    await until(
      async () => (await SubscriptionPayment.findById(o.orderId))!,
      (p) => p.status !== "created" && !p.extraCaptures?.some((e) => !e.returnedAt),
    );
    await new Promise((r) => setTimeout(r, 450));
    await stop(server);
  } else {
    const server = await startServer();
    expect(await report(server, o.orderId, providerPaymentId)).toBe(200);
    await stop(server);
  }
}
const HOWS = ["sweep", "redelivery"] as const;
const applied = (o: Owner) => ({ ...oneOfEach(o), balance: START, debits: 0 });
const appliedCases = [
  ...["captured", "previousEnded", "applied", "revenue", "paid"].map((at) => ["initial", at] as const),
  ...["captured", "applied", "revenue", "paid"].map((at) => ["renewal", at] as const),
];

describe("process killed while a gateway capture buys the month", { timeout: 60_000 }, () => {
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(appliedCases)("%s, after '%s'", async (kind, at) => {
      const o = await withOrder(kind);
      await reportKilledAt(o, at);
      await recoverBy(o, how);
      expect(await state(o)).toEqual(applied(o));
    });
  });

  it("killed before the capture is saved: no success was reported, and the repeat does it all", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "beforeCapture");
    expect((await SubscriptionPayment.findById(o.orderId))!.capturedAt).toBeUndefined();
    await recoverBy(o, "redelivery");
    expect(await state(o)).toEqual(applied(o));
  });

  it("killed after the old plan was ended, then cancelled: the old plan comes back and the card money is returned", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "previousEnded");
    const server = await startServer();
    expect(await call(server, o, "/owner/subscription/cancel")).toBe(200);
    await stop(server);
    expect(await state(o)).toMatchObject({ balance: START + PRICE, debits: 0, refunds: 1, payments: ["failed"], revenue: 0, plan: "ended", previous: "active" });
  });

  it.each(["initial", "renewal"] as const)("killed after the payment id was tied to the order, before the capture was saved (%s): the repeat uses it", async (kind) => {
    const o = await withOrder(kind);
    await reportKilledAt(o, "claimed");
    expect((await SubscriptionPayment.findById(o.orderId))!.capturedAt).toBeUndefined();
    await recoverBy(o, "redelivery");
    expect(await state(o)).toEqual(applied(o));
  });

  it("the wallet asks while a saved capture waits: the month is not charged twice", async () => {
    const o = await withOrder("initial");
    await reportKilledAt(o, "captured");
    const server = await startServer();
    expect(await pay(server, o)).toBe(409);
    await stop(server);
    expect(await state(o)).toEqual(applied(o));
  });
});

describe("process killed while a capture that buys nothing is returned", { timeout: 60_000 }, () => {
  /** The wallet bought the month and kept it; the card money is in the wallet as well, once. */
  const returned = (o: Owner) => ({ ...oneOfEach(o), balance: START, refunds: 1, payments: ["failed", "paid"] });
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(["captured", "refused", "refundCredited", "refundLine", "failed"])("after '%s'", async (at) => {
      const o = await withOrder("initial", true);
      await reportKilledAt(o, at);
      await recoverBy(o, how);
      expect(await state(o)).toEqual(returned(o));
      expect((await SubscriptionPayment.findById(o.orderId))!.returnedAt).toBeInstanceOf(Date);
    });
  });
});

describe("process killed while a second capture on a paid order is returned", { timeout: 60_000 }, () => {
  describe.each(HOWS)("recovered by %s", (how) => {
    it.each(["extraNoted", "refundCredited", "refundLine", "extraReturned"])("after '%s'", async (at) => {
      const o = await withOrder("initial");
      const server = await startServer();
      expect(await report(server, o.orderId)).toBe(200);
      await stop(server);
      await reportKilledAt(o, at, "pay_second_" + o.orderId);
      await recoverBy(o, how, "pay_second_" + o.orderId);
      // One month from the first capture; the second is in the wallet, once.
      expect(await state(o)).toEqual({ ...applied(o), balance: START + PRICE, refunds: 1 });
      expect((await SubscriptionPayment.findById(o.orderId))!.extraCaptures!.map((e) => !!e.returnedAt)).toEqual([true]);
    });
  });
});

describe("process killed while keeping a capture that matches nothing", { timeout: 60_000 }, () => {
  it.each(["beforeReview", "reviewed"])("after '%s': no success was reported, and the repeat leaves one row", async (at) => {
    const event = { event: "payment.captured", orderId: `order_lost_${at}`, paymentId: `pay_lost_${at}`, amount: 1234, currency: "INR" };
    const body = JSON.stringify(event);
    const send = (s: Server) =>
      fetch(`${s.base}/webhooks/payments`, { method: "POST", headers: { "content-type": "application/json", "x-signature": createHmac("sha256", GATEWAY_SECRET).update(body).digest("hex") }, body })
        .then((r) => r.status)
        .catch(() => "died" as const);
    const first = await startServer({ crashAt: at });
    expect(await send(first)).toBe("died");
    await expectKilled(first, at);
    expect(await GatewayCaptureReview.countDocuments({ orderId: event.orderId })).toBe(at === "reviewed" ? 1 : 0);
    const second = await startServer();
    expect(await send(second)).toBe(200);
    await stop(second);
    expect(await GatewayCaptureReview.countDocuments({ orderId: event.orderId })).toBe(1);
  });
});
