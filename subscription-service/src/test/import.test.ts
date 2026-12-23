/* Bringing the plans over: nothing is served until they are here, the copy is exact, only adds, and stops on disagreement. */
import mongoose, { type Connection } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";
import { assertTestDatabase } from "./testDatabase";

const { app, others, signedIn, internal } = await setupIntegration("evspot_subscription_gate_test");
const { getDependencies } = await import("../config/dependencies");
const { SubscriptionMeta } = await import("../models/subscriptionMeta.model");
const { PLAN_DATA_MODELS } = await import("../models/subscription.model");
const { importPlans } = await import("../services/migration/importPlans");
const { ImportGate } = await import("../services/migration/importGate");

describe("waiting for the plans", () => {
  beforeEach(async () => {
    // Each case starts as a new process on an empty database would.
    await SubscriptionMeta.deleteMany({});
    (getDependencies().importGate as unknown as { _ready: boolean })._ready = false;
    Object.assign(others, { paymentsDown: false, inPayments: 0 });
  });

  it("serves nothing while the payment service still holds plans", async () => {
    others.inPayments = 2;
    const { agent } = signedIn({ role: "owner" });
    const res = await agent.get("/owner/subscription/current");
    expect([res.status, res.body.code]).toEqual([503, "NOT_IMPORTED"]);
    expect(await internal("subscriptions.ownerHasLiveSubscription", [new mongoose.Types.ObjectId()])).toMatchObject({ status: 503, code: "NOT_IMPORTED" });
    expect((await request(app).get("/health")).status).toBe(200);
  });

  it("serves nothing while it cannot ask the payment service, then asks once and never again", async () => {
    others.paymentsDown = true;
    const { agent } = signedIn({ role: "owner" });
    expect((await agent.get("/owner/subscription/current")).status).toBe(503);
    others.paymentsDown = false;
    expect((await agent.get("/owner/subscription/current")).status).toBe(200);
    others.inPayments = 5;
    expect((await agent.get("/owner/subscription/current")).status).toBe(200);
  });

  it("serves nothing until the import has run, unless there never was an older database", async () => {
    const gate = new ImportGate(false, { legacyPlanCount: async () => 0 });
    await expect(gate.assertReady()).rejects.toMatchObject({ statusCode: 503, code: "NOT_IMPORTED" });
    await SubscriptionMeta.create({ _id: "plans-ready", source: "import", at: new Date() });
    await gate.assertReady();
  });
});

describe("the copy", () => {
  const uri = (name: string) => `mongodb://127.0.0.1:27018/${name}`;
  const { ObjectId } = mongoose.Types;
  const NAMES = PLAN_DATA_MODELS.map((m) => m.collection.name);
  let source: Connection;
  let target: Connection;

  beforeAll(async () => {
    for (const name of ["evspot_subscription_import_source_test", "evspot_subscription_import_target_test"]) assertTestDatabase(uri(name));
    source = await mongoose.createConnection(uri("evspot_subscription_import_source_test")).asPromise();
    target = await mongoose.createConnection(uri("evspot_subscription_import_target_test")).asPromise();
  });
  afterAll(async () => {
    for (const c of [source, target]) {
      await c.dropDatabase();
      await c.close();
    }
  });

  const ownerId = new ObjectId();
  const active = { _id: new ObjectId(), ownerId, planType: "fixed", status: "active", expiryDate: new Date("2027-01-02T03:04:05Z") };
  const DOCS: Record<string, Record<string, unknown>[]> = {
    subscription_plans: [{ _id: new ObjectId(), planType: "fixed", enabled: true, monthlyAmountPaise: 50_000 }],
    owner_subscriptions: [active, { _id: new ObjectId(), ownerId, planType: "commission", status: "ended" }],
  };
  const all = async (c: Connection, name: string) => await c.db!.collection(name).find().sort({ _id: 1 }).toArray();
  const counts = async (c: Connection) => await Promise.all(NAMES.map((n) => c.db!.collection(n).countDocuments()));

  beforeEach(async () => {
    await source.dropDatabase();
    await target.dropDatabase();
    for (const [name, docs] of Object.entries(DOCS)) await source.db!.collection(name).insertMany(docs.map((d) => ({ ...d })) as never[]);
  });

  it("covers every collection the service keeps", () => {
    expect(Object.keys(DOCS).sort()).toEqual([...NAMES].sort());
  });

  it("says what it would do and writes nothing until asked", async () => {
    expect(await importPlans(source, target, false)).toMatchObject({ status: "planned", conflicts: [] });
    expect(await counts(target)).toEqual([0, 0]);
  });

  it("copies every document as it is, with the unique indexes, and does nothing the second time", async () => {
    expect((await importPlans(source, target, true)).status).toBe("done");
    for (const name of NAMES) expect(await all(target, name), name).toEqual(await all(source, name));
    expect((await target.db!.collection("owner_subscriptions").indexes()).filter((i) => i.unique).length).toBeGreaterThan(1);
    expect(await counts(source)).toEqual(NAMES.map((n) => DOCS[n]!.length));
    await target.db!.collection("owner_subscriptions").updateOne({ _id: active._id }, { $set: { status: "ended" } });
    expect((await importPlans(source, target, true)).status).toBe("already_imported");
    expect((await target.db!.collection("owner_subscriptions").findOne({ _id: active._id }))!.status).toBe("ended");
  });

  it.each([
    ["another live plan for the same owner", "owner_subscriptions", { _id: new ObjectId(), ownerId, planType: "fixed", status: "active" }],
    ["another price for the same model", "subscription_plans", { _id: new ObjectId(), planType: "fixed" }],
    ["the same subscription with another status", "owner_subscriptions", { ...active, status: "expired" }],
    ["a subscription the source does not know", "owner_subscriptions", { _id: new ObjectId(), ownerId: new ObjectId(), status: "ended" }],
  ])("stops before writing when this database holds %s", async (_name, collection, there) => {
    await target.db!.collection(collection).insertOne({ ...there } as never);
    expect((await importPlans(source, target, true)).status).toBe("conflicts");
    expect((await counts(target)).reduce((a, b) => a + b, 0)).toBe(1);
    expect(await target.db!.collection("subscription_meta").countDocuments()).toBe(0);
  });
});
