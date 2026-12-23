/* What the booking and payment services ask of this one, and the one-time import from the old server's database. */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, env, createAccount, signedIn } = await setupIntegration("evspot_station_internal_test");
const { Station } = await import("@/models/station/station.model");
const { FavoriteStation } = await import("@/models/favorite/favorite.model");
const { importFromServer } = await import("@/services/migration/importFromServer");

const { EJSON } = mongoose.mongo.BSON;
const ask = (operation: string, ...args: unknown[]) =>
  request(app)
    .post(`/internal/station/${operation}`)
    .set("x-evspot-service-key", env.INTERNAL_SERVICE_KEY)
    .set("content-type", "application/json")
    .send(EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true }));
const result = async (operation: string, ...args: unknown[]) => EJSON.parse((await ask(operation, ...args)).text, { relaxed: true }) as { ok: boolean; result: any };

const make = async (name: string, ownerId: string, extra: Record<string, unknown> = {}) =>
  await Station.create({
    ownerId,
    code: `EVS-${name}`,
    name,
    address: "Kochi",
    providerType: "station_owner",
    latitude: 9.9,
    longitude: 76.2,
    connectors: [{ type: "CCS2" }],
    reviewStatus: "approved",
    ...extra,
  });

describe("internal operations", () => {
  it("need the service key: a signed-in person is not enough", async () => {
    expect((await request(app).post("/internal/station/stations.findByOwner").send({})).status).toBe(401);
    expect((await signedIn({ role: "admin" }).agent.post("/internal/station/stations.findByOwner").send({})).status).toBe(401);
  });

  it("answer which stations can be booked, with ids and times as they are", async () => {
    const owner = createAccount({ role: "owner" }).id;
    const shown = await make("shown", owner);
    const hidden = await make("hidden", owner, { reviewStatus: "pending" });
    const one = await result("stations.findApprovedById", shown.id);
    expect(one.ok).toBe(true);
    expect(one.result.ownerId.toString()).toBe(owner);
    expect(one.result.createdAt).toBeInstanceOf(Date);
    expect((await result("stations.findApprovedById", hidden.id)).result).toBeNull();
    expect((await result("stations.findApprovedByIds", [shown.id, hidden.id, "nonsense"])).result.map((s: { name: string }) => s.name)).toEqual(["shown"]);
    expect((await result("stations.findByOwner", owner)).result).toHaveLength(2);
    expect((await result("stations.overview", 5)).result).toMatchObject({ approved: 1, pending: [{ name: "hidden" }], reviewed: [] });
  });

  it("refuse an unknown operation or a malformed call", async () => {
    expect((await ask("stations.dropEverything")).status).toBe(404);
    expect((await request(app).post("/internal/station/stations.findByOwner").set("x-evspot-service-key", env.INTERNAL_SERVICE_KEY).send({ count: 99 })).status).toBe(400);
  });
});

describe("the import from the old server's database", () => {
  it("copies only what is missing, without telling anyone again, and can be run twice", async () => {
    await Station.deleteMany({});
    await FavoriteStation.deleteMany({});
    const source = mongoose.connection.useDb(`${mongoose.connection.name.replace(/_test$/, "")}_source_test`).db!;
    await source.dropDatabase();
    const ownerId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const here = await make("EVS-000009", ownerId.toString(), { code: "EVS-000009" });
    const older = {
      _id: new mongoose.Types.ObjectId(),
      ownerId,
      code: "EVS-000002",
      name: "Older",
      address: "Kochi",
      latitude: 9,
      longitude: 76,
      connectors: [{ type: "CCS2" }],
      status: "available",
      providerType: "station_owner",
      reviewStatus: "approved",
      reviewedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const deleted = { ...older, _id: new mongoose.Types.ObjectId(), code: "EVS-000003", name: "Deleted" };
    const clash = { ...older, _id: new mongoose.Types.ObjectId(), code: "EVS-000009", name: "Same code" };
    await source.collection("ev_stations").insertMany([older, deleted, clash, { ...older, _id: here._id }]);
    await source.collection("ev_station_tombstones").insertOne({ _id: deleted._id as never, deletedAt: new Date() });
    await source.collection("user_favorite_stations").insertOne({ userId, stationId: older._id, createdAt: new Date() });

    expect(await importFromServer(source, mongoose.connection.db!, { apply: false })).toEqual({ stations: { missing: 2, inserted: 0 }, favorites: { missing: 1, inserted: 0 } });
    expect(await Station.countDocuments({})).toBe(1);
    expect(await importFromServer(source, mongoose.connection.db!, { apply: true })).toEqual({ stations: { missing: 2, inserted: 2 }, favorites: { missing: 1, inserted: 1 } });
    expect(await importFromServer(source, mongoose.connection.db!, { apply: true })).toEqual({ stations: { missing: 0, inserted: 0 }, favorites: { missing: 0, inserted: 0 } });

    const codes = (await Station.find({}).sort({ code: 1 })).map((s) => `${s.name}:${s.code}`);
    expect(codes).toEqual(["Older:EVS-000002", "EVS-000009:EVS-000009", "Same code:EVS-000010"]);
    const copied = await Station.findById(older._id);
    expect(copied!.syncedVersion).toBe(copied!.syncVersion);
    expect(copied!.noticed!.reviewedAt).toEqual(older.reviewedAt);
    expect((await mongoose.connection.db!.collection("counters").findOne({ _id: "station" as never }))!.seq).toBeGreaterThanOrEqual(10);
    await source.dropDatabase();
  });
});
