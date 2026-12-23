/*
 * Paying a plan from the wallet: one charge per plan month however often and however concurrently it is asked for, finished
 * safely after a stop at any step, and safe against a worker that wakes up late. A "crash" is a step that throws: nothing
 * catches it to undo anything, so the database is left as a stopped process would leave it.
 */
import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { setupIntegration, planData } from "./integration";
import type { WalletLine } from "./wallet";
import type { PaymentStep } from "../services/payment/walletPlanPayments";

const { signedIn, wallet, subscriptions } = await setupIntegration("evspot_wallet_plan_payment_test", { wallet: true });
const { SubscriptionPayment, RevenueEntry } = await import("../models/payment.model");
const { SubscriptionPlan, OwnerSubscription } = planData();
const { Wallet, WalletTransaction } = wallet;
const { PaymentRepository } = await import("../repositories/payment.repository");
const { WalletPlanPayments } = await import("../services/payment/walletPlanPayments");
const { getDependencies } = await import("../config/dependencies");
/** The subscription service, as this one calls it. */
const plans = () => getDependencies().plans;
const { wallet: walletService, walletPlanPayments } = getDependencies();
const reconcile = await (await import("./report")).reportOver(wallet, subscriptions);

const PRICE = 50_000;
const DAY = 24 * 60 * 60 * 1000;
const START = 200_000;
/** Past every lease, so the sweep looks at anything unfinished. */
const later = () => new Date(Date.now() + 10 * 60_000);
const oid = (id: string) => new mongoose.Types.ObjectId(id);

async function owner() {
  await SubscriptionPlan.updateOne({ planType: "fixed" }, { $set: { enabled: true, monthlyAmountPaise: PRICE, version: 1 } }, { upsert: true });
  const o = await signedIn({ role: "owner", subscribed: false });
  await o.agent
    .post("/owner/wallet/topup")
    .send({ amountRupees: START / 100 })
    .expect(200);
  const res = await o.agent.post("/owner/subscription/select").send({ model: "fixed" }).expect(201);
  return { ...o, id: o.account.id, subscriptionId: res.body.data.subscription.id as string };
}
type Owner = Awaited<ReturnType<typeof owner>>;
const pay = (o: Owner) => o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: o.subscriptionId });
const renew = (o: Owner) => o.agent.post("/owner/subscription/fixed/renew/wallet").send({});
/** An owner whose paid month is in its last days. */
async function dueForRenewal() {
  const o = await owner();
  await pay(o).expect(201);
  const expiry = new Date(Date.now() + 2 * DAY);
  await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: expiry });
  return { ...o, expiry };
}
const sub = async (o: Owner) => (await OwnerSubscription.findById(o.subscriptionId))!;
/** Everything that would show a second charge, or a month given twice. */
async function money(o: Owner) {
  const userId = oid(o.id);
  const lines: WalletLine[] = await WalletTransaction.find({ userId, type: { $in: ["subscription", "refund"] } });
  return {
    balance: (await Wallet.findOne({ userId }))!.balancePaise,
    debits: lines.filter((l) => l.type === "subscription").length,
    refunds: lines.filter((l) => l.type === "refund").length,
    payments: (await SubscriptionPayment.find({ ownerId: userId }).sort({ createdAt: 1, _id: 1 })).map((p) => p.status),
    revenue: await RevenueEntry.countDocuments({ ownerId: userId }),
    applied: (await sub(o)).appliedPayments?.length ?? 0,
  };
}
const chargedOnce = { balance: START - PRICE, debits: 1, refunds: 0, payments: ["paid"], revenue: 1, applied: 1 };
const renewedOnce = { balance: START - 2 * PRICE, debits: 2, refunds: 0, payments: ["paid", "paid"], revenue: 2, applied: 2 };

/** A worker of its own, as another process or the process after a restart would be. */
const worker = (step?: (s: PaymentStep) => Promise<void>) => new WalletPlanPayments(new PaymentRepository(), walletService, plans(), async () => undefined, step);
const crashingAt = (at: PaymentStep) =>
  worker(async (s) => {
    if (s === at) throw new Error(`crash at ${at}`);
  });
/** A worker that stops at a step until it is let go. */
function paused(at: PaymentStep) {
  let reached!: () => void;
  let release!: () => void;
  const atStep = new Promise<void>((r) => (reached = r));
  const gate = new Promise<void>((r) => (release = r));
  const service = worker(async (s) => {
    if (s !== at) return;
    reached();
    await gate;
  });
  return { service, atStep, release };
}
const start = async (service: InstanceType<typeof WalletPlanPayments>, o: Owner, kind: "initial" | "renewal" = "initial") => service.pay(await sub(o), kind, { mode: "simulated" });

describe("one charge per plan month", () => {
  it("the database refuses two records with one reference", async () => {
    const indexes = await SubscriptionPayment.collection.indexes();
    expect(indexes.find((i) => Object.keys(i.key).join() === "providerOrderId")?.unique).toBe(true);
  });

  it("many requests at once to pay a selection take the money once, and every success is the same payment", async () => {
    const o = await owner();
    const answers = await Promise.all(Array.from({ length: 8 }, () => pay(o)));
    const paid = answers.filter((a) => a.status === 201);
    expect(paid.length).toBeGreaterThan(0);
    expect(answers.filter((a) => a.status !== 201 && a.status !== 409)).toEqual([]);
    expect(new Set(paid.map((a) => a.body.data.payment.id)).size).toBe(1);
    expect(await money(o)).toEqual(chargedOnce);
  });

  it("many requests at once to renew take one month and add one month", async () => {
    const o = await dueForRenewal();
    const answers = await Promise.all(Array.from({ length: 8 }, () => renew(o)));
    expect(answers.filter((a) => a.status === 201).length).toBeGreaterThan(0);
    expect(answers.filter((a) => a.status !== 201 && a.status !== 409)).toEqual([]);
    expect(await money(o)).toEqual(renewedOnce);
    const after = await sub(o);
    expect(after.expiryDate).toEqual(after.appliedPayments![1]!.periodEnd);
    expect(after.appliedPayments![1]!.periodStart).toEqual(o.expiry);
  });

  it.each(["initial", "renewal"] as const)("workers that all read the plan before any of them paid (%s)", async (kind) => {
    const o = kind === "initial" ? await owner() : await dueForRenewal();
    const snapshot = await sub(o);
    const results = await Promise.all(Array.from({ length: 6 }, () => worker().pay(snapshot, kind, { mode: "simulated" })));
    expect(new Set(results.map((p) => p._id.toString())).size).toBe(1);
    expect(await money(o)).toEqual(kind === "initial" ? chargedOnce : renewedOnce);
    // Asked again later, with what was read back then.
    expect((await worker().pay(snapshot, kind, {}))._id.toString()).toBe(results[0]!._id.toString());
    expect(await money(o)).toEqual(kind === "initial" ? chargedOnce : renewedOnce);
  });

  it("asking again after success takes nothing", async () => {
    const o = await owner();
    await pay(o).expect(201);
    await pay(o).expect(409);
    expect(await money(o)).toEqual(chargedOnce);
    const due = await dueForRenewal();
    await renew(due).expect(201);
    await renew(due).expect(409);
    expect(await money(due)).toEqual(renewedOnce);
  });

  it("too little money: nothing is taken or recorded", async () => {
    const o = await owner();
    await Wallet.updateOne({ userId: o.id }, { balancePaise: PRICE - 1 });
    for (let i = 0; i < 2; i++) expect((await pay(o)).body.code).toBe("INSUFFICIENT_BALANCE");
    expect(await money(o)).toEqual({ balance: PRICE - 1, debits: 0, refunds: 0, payments: [], revenue: 0, applied: 0 });
  });

  it("money gone between the check and the debit: that attempt is closed, and the next has its own record", async () => {
    const o = await owner();
    await Wallet.updateOne({ userId: o.id }, { balancePaise: PRICE - 1 });
    const wallet = Object.create(walletService) as typeof walletService;
    wallet.balanceOf = async () => PRICE;
    await expect(start(new WalletPlanPayments(new PaymentRepository(), wallet, plans(), async () => undefined), o)).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE" });
    await o.agent.post("/owner/wallet/topup").send({ amountRupees: 10 }).expect(200);
    await pay(o).expect(201);
    expect(await money(o)).toMatchObject({ balance: 999, debits: 1, payments: ["failed", "paid"], applied: 1 });
    const references = (await SubscriptionPayment.find({ ownerId: o.id }).sort({ createdAt: 1 })).map((p) => p.providerOrderId);
    expect(references).toEqual([1, 2].map((n) => `wallet:${o.id}:${o.subscriptionId}:initial:${n}`));
  });
});

const AFTER_DEBIT: PaymentStep[] = ["debited", "history", "applied", "revenue"];

describe.each(["initial", "renewal"] as const)("a stop part way through (%s)", (kind) => {
  const prepare = async () => (kind === "initial" ? await owner() : await dueForRenewal());
  const done = kind === "initial" ? chargedOnce : renewedOnce;
  const again = (o: Owner) => (kind === "initial" ? pay(o) : renew(o));

  it.each(AFTER_DEBIT)("after '%s': the sweep finishes it, once", async (step) => {
    const o = await prepare();
    await expect(start(crashingAt(step), o, kind)).rejects.toThrow("crash");
    expect((await money(o)).payments.at(-1)).toBe("created");
    await worker().recover(later());
    await worker().recover(later());
    expect(await money(o)).toEqual(done);
  });

  it.each(AFTER_DEBIT)("after '%s': the owner asking again finishes it, without a second charge", async (step) => {
    const o = await prepare();
    await expect(start(crashingAt(step), o, kind)).rejects.toThrow("crash");
    const res = await again(o);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await money(o)).toEqual(done);
  });

  it("before the debit: nothing was taken; the sweep gives it up and the next request charges once", async () => {
    const o = await prepare();
    const before = await money(o);
    await expect(start(crashingAt("claimed"), o, kind)).rejects.toThrow("crash");
    await worker().recover(later());
    expect(await money(o)).toEqual({ ...before, payments: [...before.payments, "failed"] });
    await again(o).expect(201);
    expect(await money(o)).toEqual({ ...done, payments: [...before.payments, "failed", "paid"] });
  });

  it("before the debit: asking again, without the sweep, uses the same record", async () => {
    const o = await prepare();
    await expect(start(crashingAt("claimed"), o, kind)).rejects.toThrow("crash");
    await again(o).expect(201);
    expect(await money(o)).toEqual(done);
  });

  it("after it was marked paid: nothing is left to do", async () => {
    const o = await prepare();
    await expect(start(crashingAt("paid"), o, kind)).rejects.toThrow("crash");
    await worker().recover(later());
    await again(o).expect(409);
    expect(await money(o)).toEqual(done);
  });
});

describe("a plan that can no longer take the payment", () => {
  it("cancelled after the money was taken: it is returned once", async () => {
    const o = await owner();
    await expect(start(crashingAt("history"), o)).rejects.toThrow("crash");
    await o.agent.post("/owner/subscription/cancel").expect(200);
    await worker().recover(later());
    expect(await money(o)).toEqual({ balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, applied: 0 });
  });

  it("a stop between the refund and closing the record returns it once", async () => {
    const o = await owner();
    await expect(start(crashingAt("history"), o)).rejects.toThrow("crash");
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { status: "ended" });
    const repo = new PaymentRepository();
    repo.settlePayment = async () => {
      throw new Error("crash");
    };
    await new WalletPlanPayments(repo, walletService, plans(), async () => undefined).recover(later());
    expect((await money(o)).payments).toEqual(["created"]);
    await worker().recover(later());
    expect(await money(o)).toEqual({ balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, applied: 0 });
  });

  it("a renewal whose month ran out first brings the plan back for a month from now", async () => {
    const o = await dueForRenewal();
    const ended = new Date(Date.now() - DAY);
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: ended });
    await expect(start(crashingAt("debited"), o, "renewal")).rejects.toThrow("crash");
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { status: "expired" });
    await worker().recover(later());
    const after = await sub(o);
    expect([after.status, after.expiryDate!.getTime() > Date.now() + 27 * DAY]).toEqual(["active", true]);
    expect(await money(o)).toEqual(renewedOnce);
  });
});

describe("a worker that wakes up late", () => {
  it("after the sweep gave the payment up, it takes nothing", async () => {
    const o = await owner();
    const slow = paused("claimed");
    const result = start(slow.service, o).catch((e: Error) => e);
    await slow.atStep;
    await worker().recover(later());
    slow.release();
    expect(await result).toBeInstanceOf(Error);
    expect(await money(o)).toEqual({ balance: START, debits: 0, refunds: 0, payments: ["failed"], revenue: 0, applied: 0 });
  });

  it.each(["claimed", "debited", "history", "applied", "revenue"] as const)("held at '%s' while another finished, it changes nothing", async (step) => {
    const o = await dueForRenewal();
    const slow = paused(step);
    const result = start(slow.service, o, "renewal");
    await slow.atStep;
    await renew(o).expect(201);
    const expiry = (await sub(o)).expiryDate;
    slow.release();
    expect((await result).status).toBe("paid");
    expect(await money(o)).toEqual(renewedOnce);
    expect((await sub(o)).expiryDate).toEqual(expiry);
  });

  it("waking after the payment's marker was cleared away, it is still refused", async () => {
    // A renewal: the plan would still take it, so the wallet alone stands between this worker and a second charge.
    const o = await dueForRenewal();
    // Held at the debit itself, having already checked that the month is due.
    const slow = heldAtDebit();
    const result = start(slow.service, o, "renewal");
    await slow.atWrite;
    await renew(o).expect(201);
    // A month passes: the settled marker is old, and the next wallet write of this kind drops it.
    await Wallet.collection.updateOne({ userId: oid(o.id) }, { $set: { "energyMarkers.$[].at": new Date(Date.now() - 31 * DAY) } });
    await wallet.service.creditEnergyOnce(o.id, 100, `energy:${new mongoose.Types.ObjectId().toString()}`);
    const paymentId = (await SubscriptionPayment.findOne({ ownerId: o.id, kind: "renewal" }))!._id.toString();
    expect(await walletService.debitTaken(o.id, `plan:${paymentId}`)).toBe(false);
    slow.release();
    expect((await result).status).toBe("paid");
    expect((await money(o)).balance).toBe(START - 2 * PRICE + 100);
    expect((await money(o)).debits).toBe(2);
  });

  it("told the balance is short just as another worker took the money, it does not close the payment as unpaid", async () => {
    const o = await owner();
    let first = true;
    const wallet = Object.create(walletService) as typeof walletService;
    wallet.debitPlanOnce = async (...args) => {
      if (!first) return await walletService.debitPlanOnce(...args);
      first = false;
      await walletService.debitPlanOnce(...args);
      return { status: "insufficient" };
    };
    const service = new WalletPlanPayments(new PaymentRepository(), wallet, plans(), async () => undefined);
    expect((await start(service, o)).status).toBe("paid");
    expect(await money(o)).toEqual(chargedOnce);
  });

  it("held while the selection was cancelled and refunded, it neither applies the plan nor refunds again", async () => {
    const o = await owner();
    const slow = paused("history");
    const result = start(slow.service, o).catch((e: Error) => e);
    await slow.atStep;
    await o.agent.post("/owner/subscription/cancel").expect(200);
    slow.release();
    expect(await result).toBeInstanceOf(Error);
    expect(await money(o)).toEqual({ balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, applied: 0 });
  });
});

describe("the sweep and the report", () => {
  it("leaves recent payments, and ones from before keyed charges, alone", async () => {
    const o = await owner();
    await expect(start(crashingAt("debited"), o)).rejects.toThrow("crash");
    await worker().recover();
    expect((await money(o)).payments).toEqual(["created"]);
    const old = await SubscriptionPayment.create({
      ownerId: o.id,
      subscriptionId: o.subscriptionId,
      kind: "initial",
      amountPaise: PRICE,
      status: "created",
      provider: "wallet",
      providerOrderId: `wallet_${new mongoose.Types.ObjectId().toString()}`,
    });
    await walletPlanPayments.recover(later());
    expect((await SubscriptionPayment.findById(old._id))!.status).toBe("created");
  });

  it("the report is silent about finished payments, and names a charge that is not yet completed", async () => {
    const about = async (id: string) => (await reconcile(new Date(), 0)).findings.filter((f) => f.refs.userId === id).map((f) => f.code);
    const o = await dueForRenewal();
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { expiryDate: (await sub(o)).appliedPayments![0]!.periodEnd });
    expect(await about(o.id)).toEqual([]);
    const stuck = await owner();
    await expect(start(crashingAt("history"), stuck)).rejects.toThrow("crash");
    expect(await about(stuck.id)).toContain("wallet_charge_not_completed");
    await worker().recover(later());
    expect(await about(stuck.id)).toEqual([]);
  });

  it("the report names a debit whose history line was never written", async () => {
    const o = await owner();
    await expect(start(crashingAt("debited"), o)).rejects.toThrow("crash");
    const codes = (await reconcile(new Date(), 0)).findings.filter((f) => f.refs.userId === o.id).map((f) => f.code);
    expect(codes.join()).toContain("plan_history_line_missing");
  });
});

/** A worker held just before its debit reaches the wallet. */
function heldAtDebit() {
  let reached!: () => void;
  let release!: () => void;
  const atWrite = new Promise<void>((r) => (reached = r));
  const gate = new Promise<void>((r) => (release = r));
  const wallet = Object.create(walletService) as typeof walletService;
  wallet.debitPlanOnce = async (...args) => {
    reached();
    await gate;
    return await walletService.debitPlanOnce(...args);
  };
  return { service: new WalletPlanPayments(new PaymentRepository(), wallet, plans(), async () => undefined), atWrite, release };
}

/** A worker held just before one of its writes to the database, after it has decided to make it. */
function heldBefore(method: "applyPayment" | "creditRevenue" | "settlePayment" | "refusePayment") {
  let reached!: () => void;
  let release!: () => void;
  const atWrite = new Promise<void>((r) => (reached = r));
  const gate = new Promise<void>((r) => (release = r));
  const held = async () => {
    reached();
    await gate;
  };
  const repo = new PaymentRepository();
  const client = Object.create(plans()) as ReturnType<typeof plans>;
  if (method === "applyPayment") {
    // The plan's own write is made in the subscription service: held before this worker asks for it.
    client.applyPayment = async (ref) => {
      await held();
      return await plans().applyPayment(ref);
    };
  } else if (method === "refusePayment") {
    // Written by the subscription service, so it is held there.
    const proto = planData().SubscriptionRepository.prototype;
    const write = proto.refusePayment as (...args: unknown[]) => Promise<boolean>;
    vi.spyOn(proto, "refusePayment").mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
      await held();
      return await write.apply(this, args);
    });
  } else {
    const original = (repo[method] as (...args: unknown[]) => Promise<unknown>).bind(repo);
    (repo as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
      await held();
      return await original(...args);
    };
  }
  return { service: new WalletPlanPayments(repo, walletService, client, async () => undefined), atWrite, release };
}

describe("a newer worker takes over while an older one is between a decision and its write", () => {
  it.each(["applyPayment", "creditRevenue", "settlePayment"] as const)("held before %s: the older one adds nothing when it wakes", async (method) => {
    const o = await dueForRenewal();
    const old = heldBefore(method);
    const result = start(old.service, o, "renewal");
    await old.atWrite;
    await renew(o).expect(201);
    const before = await sub(o);
    old.release();
    expect((await result).status).toBe("paid");
    expect(await money(o)).toEqual(renewedOnce);
    expect((await sub(o)).expiryDate).toEqual(before.expiryDate);
    expect((await sub(o)).updatedAt).toEqual(before.updatedAt);
  });

  // Workers do not own a payment: whichever runs may carry out the steps that remain. Each step still happens once.
  it.each(["debited", "history", "applied", "revenue"] as const)("both stopped part way: the older one may finish the newer one's work, once ('%s')", async (step) => {
    const o = await dueForRenewal();
    const [old, newer] = [paused("debited"), paused(step)];
    const first = start(old.service, o, "renewal");
    await old.atStep;
    const second = start(newer.service, o, "renewal");
    await newer.atStep;
    old.release();
    expect((await first).status).toBe("paid");
    newer.release();
    expect((await second).status).toBe("paid");
    expect(await money(o)).toEqual(renewedOnce);
  });

  it("held before refusing the plan while another applied it: it applies, and returns nothing", async () => {
    const o = await owner();
    await expect(start(crashingAt("history"), o)).rejects.toThrow("crash");
    // The older worker sees an ended selection and is about to refuse; the plan is then found to have the payment.
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { status: "ended" });
    const old = heldBefore("refusePayment");
    const result = old.service.recover(later());
    await old.atWrite;
    await OwnerSubscription.updateOne({ _id: o.subscriptionId }, { status: "pending" });
    await worker().recover(later());
    old.release();
    await result;
    expect(await money(o)).toEqual(chargedOnce);
  });

  it("given up by a newer worker while the older one waits to debit: it cannot debit, then or later", async () => {
    const o = await owner();
    const old = paused("claimed");
    const result = start(old.service, o).catch((e: Error) => e);
    await old.atStep;
    await worker().recover(later());
    await pay(o).expect(201);
    old.release();
    await result;
    expect(await money(o)).toEqual({ ...chargedOnce, payments: ["failed", "paid"] });
  });
});

describe("the sweep's queue", () => {
  /** As many as one pass takes. */
  const PASS = 50;

  it.each(["a conflict", "an error"])("payments that keep ending in %s do not keep a later one from being recovered", async (how) => {
    await SubscriptionPayment.deleteMany({ status: "created" });
    const o = await owner();
    await expect(start(crashingAt("debited"), o)).rejects.toThrow("crash at debited");

    // A full pass of older payments that can be neither finished nor given up.
    const stuckOwners = Array.from({ length: PASS }, () => new mongoose.Types.ObjectId());
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    await SubscriptionPayment.collection.insertMany(
      stuckOwners.map((ownerId) => ({
        ownerId,
        subscriptionId: new mongoose.Types.ObjectId(),
        kind: "initial",
        amountPaise: PRICE,
        status: "created",
        provider: "wallet",
        providerOrderId: `wallet:${ownerId.toString()}:stuck`,
        createdAt: hourAgo,
        updatedAt: hourAgo,
      })),
    );
    const blocked = new Set(stuckOwners.map(String));
    /** The wallet as it is, except that it can do nothing with the stuck payments: they look charged, and no debit answers. */
    const wallet = Object.assign(Object.create(walletService) as typeof walletService, {
      fenceEnergyDebit: async (userId: string, key: string, gen: number) => (blocked.has(userId) ? false : await walletService.fenceEnergyDebit(userId, key, gen)),
      debitPlanOnce: async (userId: string, amount: number, key: string, seen: number) => {
        if (!blocked.has(userId)) return await walletService.debitPlanOnce(userId, amount, key, seen);
        if (how === "an error") throw new Error("database unavailable");
        return { status: "fenced" as const };
      },
      debitBlocked: async (userId: string, key: string, gen: number) => (blocked.has(userId) ? false : await walletService.debitBlocked(userId, key, gen)),
    });
    const sweep = new WalletPlanPayments(new PaymentRepository(), wallet, plans(), async () => undefined);
    const stuck = () => SubscriptionPayment.find({ ownerId: { $in: stuckOwners } }).lean();

    const first = await sweep.recover(later());
    expect(first.finished + first.failed).toBe(PASS);
    expect((await money(o)).payments).toEqual(["created"]);

    await sweep.recover(later());
    expect(await money(o)).toEqual(chargedOnce);

    // Still open, still tried again, and as old as before to whoever judges them by age. Nothing was charged twice.
    const tried = (await stuck()).map((p) => p.recoveryTriedAt!.getTime());
    await sweep.recover(later());
    const after = await stuck();
    expect(after.every((p, i) => p.status === "created" && p.updatedAt.getTime() === hourAgo.getTime() && p.recoveryTriedAt!.getTime() > tried[i]!)).toBe(true);
    expect(await money(o)).toEqual(chargedOnce);
    await SubscriptionPayment.deleteMany({ ownerId: { $in: stuckOwners } });
  });
});
