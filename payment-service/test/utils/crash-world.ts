/*
 * For the process-kill tests: the real service is killed with SIGKILL after a chosen write (see crash-server.ts), started
 * again, and the database is checked: one debit, one activation and one revenue line, or the money back exactly once.
 * The tests are in several files, each with a database of its own, so that they run side by side.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHmac, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { createServer } from "node:net";
import { createServer as createHttpServer, request } from "node:http";
import { assertTestDatabase } from "./test-database";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import type { Account } from "../../src/clients/user/user.client";
import { GatewayCaptureReview, PaymentMeta, READY_ID, RevenueEntry, SubscriptionPayment } from "./payment-models";
import { fakeUsers, listen } from "./fake-users";
import { startTestSubscriptions, SUBSCRIPTION_PATHS } from "./subscription-service";
import { startTestWallet } from "./wallet-service";
import type { WalletLine } from "./wallet-service";

export const DB = `mongodb://127.0.0.1:27018/evspot_payment_crash_${randomBytes(6).toString("hex")}_test`;
// This file drops its database, and hands it to a server it starts.
assertTestDatabase(DB);
export const SECRET = "crash-test-secret-crash-test-secret-123";
export const GATEWAY_SECRET = "crash-test-gateway-secret";
process.env.JWT_ACCESS_SECRET = SECRET;

export { GatewayCaptureReview, RevenueEntry, SubscriptionPayment };
/** Who the owners are, for this service: the user service. */
export const accounts = new Map<string, Account>();
export const users = fakeUsers(accounts);
process.env.USER_SERVICE_URL = await listen(users);
// The wallet and subscription services stay up while the server is killed, as they would.
export const wallet = await startTestWallet();
/** Where the server is now: it has another port after every restart, and the subscription service is given one address. */
let serverBase = "http://127.0.0.1:1";
const relay = createHttpServer((req, res) => {
  const out = request(serverBase + req.url, { method: req.method, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode!, answer.headers);
    answer.pipe(res);
  });
  // The server died under the call, or is not there: the caller gets no answer.
  out.on("error", () => res.destroy());
  req.pipe(out);
});
process.env.PAYMENT_SERVICE_URL = await listen(relay);
export const subscriptions = await startTestSubscriptions();
export const { SubscriptionPlan, OwnerSubscription } = subscriptions;
export const { Wallet, WalletTransaction } = wallet;
export const { accessTokenFor } = await import("./tokens");

export const SERVER_DIR = fileURLToPath(new URL("../..", import.meta.url));
export const PRICE = 50_000;
export const START = 200_000;
export const DAY = 24 * 60 * 60 * 1000;
export const oid = (id: string) => new mongoose.Types.ObjectId(id);

export interface Server {
  child: ChildProcess;
  base: string;
  output: () => string;
  dead: Promise<NodeJS.Signals | null>;
}
export const running = new Set<ChildProcess>();
/** Whether nothing on this host address holds the port. */
export const bindable = (port: number, host: string) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer()
      .once("error", () => resolve(false))
      .listen(port, host, () => probe.close(() => resolve(true)));
  });
/**
 * A port from below the range the system hands out, so that no other test file can be given it between here and the server
 * taking it. A listener on 127.0.0.1 alone can share a port with one on every address, and would then answer our requests.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    if ((await bindable(port, "127.0.0.1")) && (await bindable(port, "::"))) return port;
  }
}

export async function startServer(options: { crashAt?: string; sweepMs?: number } = {}): Promise<Server> {
  const port = await freePort();
  serverBase = `http://127.0.0.1:${port}`;
  // Node itself, not a command that runs the server in a second process: that would hide the signal and outlive a kill.
  const child = spawn(process.execPath, ["test/utils/crash-server.mjs"], {
    cwd: SERVER_DIR,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      APP_ENV: "test",
      PORT: String(port),
      MONGODB_URI: DB,
      JWT_ACCESS_SECRET: SECRET,
      PAYMENTS_SIMULATED: "true",
      PAYMENT_GATEWAY_SECRET: GATEWAY_SECRET,
      SWEEP_INTERVAL_MS: String(options.sweepMs ?? 0),
      WALLET_SERVICE_URL: wallet.url,
      SUBSCRIPTION_SERVICE_URL: subscriptions.url,
      USER_SERVICE_URL: process.env.USER_SERVICE_URL,
      NOTIFICATION_SERVICE_URL: "http://127.0.0.1:1",
      LOG_LEVEL: "info",
      // "refundCredited" and "previousEnded" are writes of the other services, so they are made from here.
      ...(options.crashAt && !(options.crashAt in ELSEWHERE) ? { CRASH_AT: options.crashAt } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.add(child);
  let output = "";
  child.stdout!.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr!.on("data", (d: Buffer) => (output += d.toString()));
  const elsewhere = options.crashAt ? ELSEWHERE[options.crashAt] : undefined;
  elsewhere?.(child, () => (output += `\nCRASH ${options.crashAt}\n`));
  const dead = new Promise<NodeJS.Signals | null>((r) => child.once("exit", (_c, signal) => (running.delete(child), r(signal))));
  const deadline = Date.now() + 20_000;
  const answers = () =>
    fetch(`${serverBase}/health`).then(
      (r) => r.ok,
      () => false,
    );
  while (!(await answers())) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Server did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { child, base: `http://127.0.0.1:${port}`, output: () => output, dead };
}
/**
 * The one crash point inside the wallet service: a refund credited, its history line not yet written. Both stop there: the
 * server is killed, and the wallet's operation fails instead of going on.
 */
export function dieInTheWallet(child: ChildProcess, note: () => void): void {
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
/**
 * The one crash point inside the subscription service: the old plan ended to make way, the new one not yet active. Both stop
 * there: the server is killed, and the subscription service's operation fails instead of going on.
 */
export function dieInSubscriptions(child: ChildProcess, note: () => void): void {
  const repository = subscriptions.SubscriptionRepository.prototype as { transition: (...args: unknown[]) => Promise<unknown> };
  const original = repository.transition;
  const spy = vi.spyOn(repository, "transition").mockImplementation(async function (this: unknown, ...args: unknown[]) {
    const result = await original.apply(this, args);
    const set = args[2] as { status?: string; endedReason?: string };
    if (set.status !== "ended" || !set.endedReason?.startsWith("Switched")) return result;
    spy.mockRestore();
    note();
    child.kill("SIGKILL");
    throw new Error("the subscription service stopped here");
  });
  child.once("exit", () => spy.mockRestore());
}
const ELSEWHERE: Record<string, (child: ChildProcess, note: () => void) => void> = { refundCredited: dieInTheWallet, previousEnded: dieInSubscriptions };
export const stop = async (s: Server) => {
  s.child.kill("SIGKILL");
  await s.dead;
};
/** The server died by its own SIGKILL at the point asked for. */
export async function expectKilled(s: Server, at: string) {
  expect(await s.dead, s.output()).toBe("SIGKILL");
  expect(s.output()).toContain(`CRASH ${at}`);
}

beforeAll(async () => {
  await mongoose.connect(DB);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  // Nothing to bring over, so the sweep may run.
  await PaymentMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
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
  await subscriptions.stop();
  relay.close();
  users.close();
});

export interface Owner {
  id: string;
  subscriptionId: string;
  oldId: string;
  kind: "initial" | "renewal";
}
/** For a failure message: what the last request was told. */
export let lastAnswer = "";
export const call = async (s: Server, o: { id: string }, path: string, body: unknown = {}) =>
  // As the gateway routes: a plan address to the subscription service.
  await fetch((SUBSCRIPTION_PATHS.test(path) ? subscriptions.url : s.base) + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ev_${o.id}_access=${accessTokenFor(o.id, "owner")}`, "x-session-role": o.id },
    body: JSON.stringify(body),
  }).then(async (r) => {
    lastAnswer = `${path} -> ${r.status} ${(await r.text()).slice(0, 300)}`;
    return r.status;
  });
/** The request that pays; "died" when the server was killed under it. */
export const pay = async (s: Server, o: Owner) =>
  await call(s, o, o.kind === "initial" ? "/owner/subscription/fixed/pay/wallet" : "/owner/subscription/fixed/renew/wallet", o.kind === "initial" ? { subscriptionId: o.subscriptionId } : {}).catch(
    () => "died" as const,
  );

export let n = 0;
/**
 * An owner about to pay. For "initial" they are on a commission plan and have selected the fixed one, so that the switch is
 * part of what can be interrupted. For "renewal" their paid month is in its last days.
 */
export async function newOwner(kind: "initial" | "renewal"): Promise<Owner> {
  n += 1;
  const user = { _id: new mongoose.Types.ObjectId() };
  accounts.set(user._id.toString(), {
    id: user._id.toString(),
    name: `Owner ${n}`,
    email: `crash${n}@example.test`,
    role: "owner",
    ownerStatus: "approved",
    blocked: false,
    createdAt: new Date().toISOString(),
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

export async function state(o: Owner) {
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
export const oneOfEach = (o: Owner) => ({
  balance: START - PRICE,
  debits: 1,
  refunds: 0,
  payments: ["paid"],
  revenue: 1,
  applied: 1,
  plan: "active",
  ...(o.kind === "initial" ? { previous: "ended" } : {}),
});
/** Stands in for the minute the sweep waits before it looks at a payment. */
export const age = () => SubscriptionPayment.collection.updateMany({ status: "created" }, { $set: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
export async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 8_000): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!ok(value) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    value = await read();
  }
  return value;
}
/** Starts a server with the sweep on and waits until nothing of this owner is left open. */
export async function sweepRestart(o: Owner) {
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
export async function retryRestart(o: Owner) {
  const server = await startServer();
  const status = await pay(server, o);
  await stop(server);
  return status;
}

export const INITIAL = ["record", "debit", "history", "previousEnded", "applied", "revenue", "paid", "settled"];
export const RENEWAL = ["record", "debit", "history", "applied", "revenue", "paid", "settled"];
export const cases = [...INITIAL.map((at) => ["initial", at] as const), ...RENEWAL.map((at) => ["renewal", at] as const)];

export async function killAt(kind: "initial" | "renewal", at: string) {
  const o = await newOwner(kind);
  const server = await startServer({ crashAt: at });
  expect(await pay(server, o)).toBe("died");
  await expectKilled(server, at);
  return o;
}
export const finished = (at: string) => at === "paid" || at === "settled";

/** The gateway's server-to-server report of a capture; "died" when the server was killed under it. */
export async function report(s: Server, paymentId: string, providerPaymentId = `pay_${paymentId}`) {
  const order = (await SubscriptionPayment.findById(paymentId))!.providerOrderId;
  const body = JSON.stringify({ event: "payment.captured", orderId: order, paymentId: providerPaymentId, amount: PRICE, currency: "INR" });
  const signature = createHmac("sha256", GATEWAY_SECRET).update(body).digest("hex");
  return await fetch(`${s.base}/webhooks/payments`, { method: "POST", headers: { "content-type": "application/json", "x-signature": signature }, body })
    .then((r) => r.status)
    .catch(() => "died" as const);
}
/** An owner with a gateway order open for the month, and, if asked, the month then paid from the wallet. */
export async function withOrder(kind: "initial" | "renewal", walletPaid = false) {
  const o = await newOwner(kind);
  const server = await startServer();
  const path = kind === "initial" ? "/owner/subscription/fixed/pay" : "/owner/subscription/fixed/renew";
  expect(await call(server, o, path, kind === "initial" ? { subscriptionId: o.subscriptionId } : {})).toBe(201);
  const orderId = (await SubscriptionPayment.findOne({ ownerId: o.id }))!._id.toString();
  if (walletPaid) expect(await pay(server, o)).toBe(201);
  await stop(server);
  return { ...o, orderId };
}
export type Ordered = Awaited<ReturnType<typeof withOrder>>;
/** Dies under the gateway's report at the point asked for. */
export async function reportKilledAt(o: Ordered, at: string, providerPaymentId?: string) {
  const server = await startServer({ crashAt: at });
  expect(await report(server, o.orderId, providerPaymentId)).toBe("died");
  await expectKilled(server, at);
}
/** Recovery: by the sweep alone, or with the sweep off by the gateway repeating its call. */
export async function recoverBy(o: Ordered, how: "sweep" | "redelivery", providerPaymentId?: string) {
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
export const HOWS = ["sweep", "redelivery"] as const;
export const applied = (o: Owner) => ({ ...oneOfEach(o), balance: START, debits: 0 });
export const appliedCases = [
  ...["captured", "previousEnded", "applied", "revenue", "paid"].map((at) => ["initial", at] as const),
  ...["captured", "applied", "revenue", "paid"].map((at) => ["renewal", at] as const),
];
