/* Bringing the server's plans and payments over: it copies them exactly, only adds, and stops when the two sides disagree. */
import mongoose, { type Connection } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PAYMENT_MODELS } from "../models/subscription.model";
import { importFromServer } from "../services/migration/importFromServer";
import { assertTestDatabase } from "./testDatabase";

const uri = (name: string) => `mongodb://127.0.0.1:27018/${name}`;
const { ObjectId } = mongoose.Types;
const NAMES = PAYMENT_MODELS.map((m) => m.collection.name);
let source: Connection;
let target: Connection;

beforeAll(async () => {
  for (const name of ["evspot_payment_import_source_test", "evspot_payment_import_target_test"]) assertTestDatabase(uri(name));
  source = await mongoose.createConnection(uri("evspot_payment_import_source_test")).asPromise();
  target = await mongoose.createConnection(uri("evspot_payment_import_target_test")).asPromise();
});
afterAll(async () => {
  for (const c of [source, target]) {
    await c.dropDatabase();
    await c.close();
  }
});

const ownerId = new ObjectId();
const at = new Date("2026-01-02T03:04:05Z");
const plan = { _id: new ObjectId(), planType: "fixed", enabled: true, monthlyAmountPaise: 50_000, version: 3 };
const active = { _id: new ObjectId(), ownerId, planType: "fixed", status: "active", expiryDate: at, somethingOlder: 1 };
const paid = { _id: new ObjectId(), ownerId, subscriptionId: active._id, amountPaise: 50_000, status: "paid", providerOrderId: "order_1", providerPaymentId: "pay_1", createdAt: at };
const DOCS: Record<string, Record<string, unknown>[]> = {
  subscription_plans: [plan],
  owner_subscriptions: [active, { _id: new ObjectId(), ownerId, planType: "commission", status: "ended" }, { _id: new ObjectId(), ownerId, planType: "commission", status: "ended" }],
  subscription_payments: [paid, { _id: new ObjectId(), ownerId, amountPaise: 700, status: "failed", providerOrderId: "order_2" }],
  revenue_entries: [{ _id: new ObjectId(), ownerId, paymentId: paid._id, amountPaise: 50_000 }],
  commission_transactions: [{ _id: new ObjectId(), ownerId, bookingId: new ObjectId(), commissionPaise: 300 }],
  gateway_capture_reviews: [{ _id: new ObjectId(), orderId: "lost", providerPaymentId: "pay_x", reason: "unknown_order" }],
  gateway_payment_claims: [{ _id: new ObjectId(), providerPaymentId: "pay_1", paymentId: paid._id }],
};
const all = async (c: Connection, name: string) => await c.db!.collection(name).find().sort({ _id: 1 }).toArray();
const counts = async (c: Connection) => await Promise.all(NAMES.map((n) => c.db!.collection(n).countDocuments()));
const marker = async () => await target.db!.collection<{ _id: string; source: string }>("payment_meta").findOne({ _id: "payments-ready" });

beforeEach(async () => {
  await source.dropDatabase();
  await target.dropDatabase();
  for (const [name, docs] of Object.entries(DOCS)) await source.db!.collection(name).insertMany(docs.map((d) => ({ ...d })) as never[]);
});

describe("importing the server's plans and payments", () => {
  it("covers every collection the service keeps from the server", () => {
    expect(Object.keys(DOCS).sort()).toEqual([...NAMES].sort());
  });

  it("says what it would do and writes nothing until asked", async () => {
    const report = await importFromServer(source, target, false);
    expect(report).toMatchObject({ status: "planned", conflicts: [] });
    expect(report.collections.find((c) => c.name === "subscription_payments")).toEqual({ name: "subscription_payments", server: 2, alreadyHere: 0, toCopy: 2, totalPaise: 50_700 });
    expect(await counts(target)).toEqual(NAMES.map(() => 0));
    expect(await marker()).toBeNull();
  });

  it("copies every document as it is, marks the database ready, and does nothing the second time", async () => {
    expect((await importFromServer(source, target, true)).status).toBe("done");
    for (const name of NAMES) expect(await all(target, name), name).toEqual(await all(source, name));
    expect(await marker()).toMatchObject({ source: "import" });
    for (const name of NAMES)
      expect(
        (await target.db!.collection(name).indexes()).some((i) => i.unique),
        name,
      ).toBe(true);
    expect(await counts(source)).toEqual(NAMES.map((n) => DOCS[n]!.length));

    // The plan has ended here since; the server's old copy must not bring it back.
    await target.db!.collection("owner_subscriptions").updateOne({ _id: active._id }, { $set: { status: "ended" } });
    expect((await importFromServer(source, target, true)).status).toBe("already_imported");
    expect((await target.db!.collection("owner_subscriptions").findOne({ _id: active._id }))!.status).toBe("ended");
  });

  it("finishes a copy that stopped half way", async () => {
    await target.db!.collection("subscription_payments").insertOne({ ...paid });
    const report = await importFromServer(source, target, true);
    expect(report.status).toBe("done");
    expect(report.collections.find((c) => c.name === "subscription_payments")).toMatchObject({ alreadyHere: 1, toCopy: 1 });
    expect(await counts(target)).toEqual(await counts(source));
  });

  it.each([
    ["another live plan for the same owner", "owner_subscriptions", { _id: new ObjectId(), ownerId, planType: "fixed", status: "active" }],
    ["the same payment with another status", "subscription_payments", { ...paid, status: "failed" }],
    ["the same gateway payment on another record", "subscription_payments", { ...paid, _id: new ObjectId(), providerOrderId: "order_9" }],
    ["revenue the server does not know", "revenue_entries", { _id: new ObjectId(), paymentId: new ObjectId(), amountPaise: 5 }],
  ])("stops before writing when this database holds %s", async (_name, collection, there) => {
    await target.db!.collection(collection).insertOne({ ...there } as never);
    const report = await importFromServer(source, target, true);
    expect(report.status).toBe("conflicts");
    expect((await counts(target)).reduce((a, b) => a + b, 0)).toBe(1);
    expect(await marker()).toBeNull();
  });
});
