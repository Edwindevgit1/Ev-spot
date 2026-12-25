/* Bringing the plans over: nothing is served until they are here, the copy is exact, only adds, and stops on disagreement. */
import { ObjectId } from "bson";
import { type Db, MongoClient } from "mongodb";
import { ConfigService } from "@nestjs/config";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PaymentClient } from "../src/clients/payment/payment.client";
import { DatabaseService } from "../src/database/database.service";
import { ImportGateService } from "../src/legacy-import/import-gate.service";
import { IMPORTED_TABLES, importPlans } from "../src/legacy-import/import-plans";
import { SubscriptionMetaRepository } from "../src/subscriptions/infrastructure/persistence/subscription-meta.repository";
import { setupIntegration } from "./utils/integration";
import { useDatabase } from "./utils/test-app";
import { createTestDatabase, dropTestDatabase, testDatabaseUrl } from "./utils/test-postgres";

const { app, nest, others, signedIn, internal } = await setupIntegration("evspot_subscription_gate_test");
const { OwnerSubscription, SubscriptionMeta, SubscriptionPlan } = await import("./utils/subscription-models");

describe("waiting for the plans", () => {
  beforeEach(async () => {
    // Each case starts as a new process on an empty database would.
    await SubscriptionMeta.deleteMany({});
    (nest.get(ImportGateService) as unknown as { ready: boolean }).ready = false;
    Object.assign(others, { paymentsDown: false, inPayments: 0 });
  });

  it("serves nothing while the payment service still holds plans", async () => {
    others.inPayments = 2;
    const { agent } = signedIn({ role: "owner" });
    const res = await agent.get("/owner/subscription/current");
    expect([res.status, res.body.code]).toEqual([503, "NOT_IMPORTED"]);
    expect(await internal("subscriptions.ownerHasLiveSubscription", [new ObjectId()])).toMatchObject({ status: 503, code: "NOT_IMPORTED" });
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
    const gate = new ImportGateService(nest.get(SubscriptionMetaRepository), new ConfigService({ legacy: { noLegacyData: false } }), { legacyPlanCount: async () => 0 } as PaymentClient);
    await expect(gate.assertReady()).rejects.toMatchObject({ statusCode: 503, code: "NOT_IMPORTED" });
    await SubscriptionMeta.create({ _id: "plans-ready", source: "import", at: new Date() });
    await gate.assertReady();
  });
});

describe("the copy", () => {
  /* The source is MongoDB: what kept the plans before. */
  const database = testDatabaseUrl("evspot_subscription_import_target_test");
  const mongo = new MongoClient("mongodb://127.0.0.1:27018/evspot_subscription_import_source_test");
  let source: Db;
  let target: DatabaseService;

  const ownerId = new ObjectId();
  const active = { _id: new ObjectId(), ownerId, planType: "fixed", status: "active", expiryDate: new Date("2027-01-02T03:04:05Z") };
  const DOCS: Record<string, Record<string, unknown>[]> = {
    subscription_plans: [{ _id: new ObjectId(), planType: "fixed", enabled: true, monthlyAmountPaise: 50_000 }],
    owner_subscriptions: [active, { _id: new ObjectId(), ownerId, planType: "commission", status: "ended" }],
  };
  beforeAll(async () => {
    await mongo.connect();
    source = mongo.db();
  });
  afterAll(async () => {
    await source.dropDatabase();
    await mongo.close();
    await target.onApplicationShutdown();
    await dropTestDatabase(database);
  });
  beforeEach(async () => {
    await target?.onApplicationShutdown();
    await createTestDatabase(database);
    target = new DatabaseService(new ConfigService({ database: { url: database } }));
    await target.createSchema();
    useDatabase(target);
    await source.dropDatabase();
    for (const [name, docs] of Object.entries(DOCS)) await source.collection(name).insertMany(docs.map((d) => ({ ...d })) as never[]);
  });

  const copied = () => Promise.all(IMPORTED_TABLES.map(async (t) => (await target.query<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)).rows[0]!.n));
  const counts = async () => await Promise.all(IMPORTED_TABLES.map((n) => source.collection(n).countDocuments()));

  it("covers every table the plans are kept in", () => {
    expect(Object.keys(DOCS).sort()).toEqual([...IMPORTED_TABLES].sort());
  });

  it("says what it would do and writes nothing until asked", async () => {
    expect(await importPlans(target, source, false)).toMatchObject({ status: "planned", conflicts: [] });
    expect(await copied()).toEqual([0, 0]);
  });

  it("copies every record as it is, and does nothing the second time", async () => {
    expect((await importPlans(target, source, true)).status).toBe("done");
    expect(await copied()).toEqual(IMPORTED_TABLES.map((n) => DOCS[n]!.length));
    for (const d of DOCS.owner_subscriptions as Record<string, unknown>[]) {
      const row = (await target.query("SELECT * FROM owner_subscriptions WHERE id = $1", [String(d._id)])).rows[0];
      expect(row).toMatchObject({ owner_id: String(d.ownerId), status: d.status });
      if (d.expiryDate) expect(row.expiry_date).toEqual(d.expiryDate);
    }
    expect(await counts()).toEqual(IMPORTED_TABLES.map((n) => DOCS[n]!.length));
    await target.query("UPDATE owner_subscriptions SET status = 'ended' WHERE id = $1", [String(active._id)]);
    expect((await importPlans(target, source, true)).status).toBe("already_imported");
    expect((await target.query("SELECT status FROM owner_subscriptions WHERE id = $1", [String(active._id)])).rows[0].status).toBe("ended");
  });

  it.each([
    ["another live plan for the same owner", "owner_subscriptions", { _id: new ObjectId(), ownerId, planType: "fixed", status: "active" }],
    ["another price for the same model", "subscription_plans", { _id: new ObjectId(), planType: "fixed" }],
    ["the same subscription with another status", "owner_subscriptions", { ...active, status: "expired" }],
    ["a subscription the source does not know", "owner_subscriptions", { _id: new ObjectId(), ownerId: new ObjectId(), status: "ended" }],
  ])("stops before writing when this database holds %s", async (_name, table, there) => {
    const record = { planType: "fixed", pricing: { planVersion: 1 }, paymentStatus: "unpaid", ...there };
    if (table === "subscription_plans") await SubscriptionPlan.create(record);
    else await OwnerSubscription.create(record);
    expect((await importPlans(target, source, true)).status).toBe("conflicts");
    expect((await copied()).reduce((a, b) => a + b, 0)).toBe(1);
    expect((await target.query("SELECT count(*) AS n FROM subscription_meta")).rows[0].n).toBe(0);
  });
});
