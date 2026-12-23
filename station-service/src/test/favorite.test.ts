/* A driver's favorite stations: saved here, listed only while drivers can see them. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, plans, signedIn, createAccount } = await setupIntegration("evspot_station_favorite_test");
const { FavoriteStation } = await import("@/models/favorite/favorite.model");
const { Station } = await import("@/models/station/station.model");

let codes = 0;
const approvedStation = async (ownerId: string, name: string, extra: Record<string, unknown> = {}) =>
  await Station.create({
    ownerId,
    code: `EVS-${++codes}`,
    name,
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
    ...extra,
  });
const owner = () => createAccount({ role: "owner" }).id;

describe("favorites: who may save them", () => {
  it("needs a session", async () => {
    const res = await request(app).get("/favorites");
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, code: "UNAUTHENTICATED" });
  });

  it("is for drivers only: owners and admins are refused", async () => {
    const ownerUser = signedIn({ role: "owner" });
    const station = await approvedStation(ownerUser.account.id, "Owner's own station");
    expect((await ownerUser.agent.get("/favorites")).status).toBe(403);
    expect((await ownerUser.agent.put(`/favorites/${station.id}`)).status).toBe(403);
    expect((await signedIn({ role: "admin" }).agent.get("/favorites")).status).toBe(403);
  });
});

describe("favorites: save, list, remove", () => {
  it("starts empty", async () => {
    const res = await signedIn().agent.get("/favorites").expect(200);
    expect(res.body.data).toEqual({ stationIds: [], stations: [] });
  });

  it("saves a station once however often it is saved", async () => {
    const station = await approvedStation(owner(), "Kochi Central");
    const { account, agent } = signedIn();
    await agent.put(`/favorites/${station.id}`).expect(200);
    await agent.put(`/favorites/${station.id}`).expect(200);
    expect(await FavoriteStation.countDocuments({ userId: account.id, stationId: station.id })).toBe(1);
    expect((await agent.get("/favorites")).body.data.stationIds).toEqual([station.id]);
  });

  it("removes a station, and removing it again is still fine", async () => {
    const station = await approvedStation(owner(), "Kochi Central");
    const { agent } = signedIn();
    await agent.put(`/favorites/${station.id}`).expect(200);
    await agent.delete(`/favorites/${station.id}`).expect(200);
    await agent.delete(`/favorites/${station.id}`).expect(200);
    await agent.delete("/favorites/not-an-id").expect(200);
    expect((await agent.get("/favorites")).body.data.stationIds).toEqual([]);
  });

  it("keeps each driver's favorites to themselves", async () => {
    const station = await approvedStation(owner(), "Kochi Central");
    const asha = signedIn().agent;
    const ravi = signedIn().agent;
    await asha.put(`/favorites/${station.id}`).expect(200);
    expect((await ravi.get("/favorites")).body.data.stationIds).toEqual([]);
    await ravi.delete(`/favorites/${station.id}`).expect(200);
    expect((await asha.get("/favorites")).body.data.stationIds).toEqual([station.id]);
  });
});

describe("favorites: the saved stations themselves", () => {
  it("lists the details of each saved station, newest first, without owner details", async () => {
    const ownerId = owner();
    const older = await approvedStation(ownerId, "Older station");
    const newer = await approvedStation(ownerId, "Newer station");
    const { agent } = signedIn();
    await agent.put(`/favorites/${older.id}`).expect(200);
    await agent.put(`/favorites/${newer.id}`).expect(200);
    const res = await agent.get("/favorites").expect(200);
    expect(res.body.data.stationIds).toEqual([newer.id, older.id]);
    expect(res.body.data.stations.map((s: { name: string }) => s.name)).toEqual(["Newer station", "Older station"]);
    expect(res.body.data.stations[0]).toMatchObject({ id: newer.id, latitude: 9.93, longitude: 76.26, connectors: [{ type: "CCS2", powerKw: 60 }] });
    expect(JSON.stringify(res.body)).not.toContain(ownerId);
  });

  it("keeps a station in the saved ids but leaves it out of the list once it is no longer bookable", async () => {
    const station = await approvedStation(owner(), "Will be blocked");
    const { agent } = signedIn();
    await agent.put(`/favorites/${station.id}`).expect(200);
    await Station.updateOne({ _id: station.id }, { blocked: true });
    expect((await agent.get("/favorites").expect(200)).body.data).toEqual({ stationIds: [station.id], stations: [] });
  });
});

describe("favorites: only stations a driver can see", () => {
  it.each(["64b7f0c2a1b2c3d4e5f6a7b8", "not-an-id"])("answers 404 for %s and saves nothing", async (id) => {
    const { account, agent } = signedIn();
    const res = await agent.put(`/favorites/${id}`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, code: "NOT_FOUND" });
    expect(await FavoriteStation.countDocuments({ userId: account.id })).toBe(0);
  });

  it.each([
    ["a station still waiting for review", { reviewStatus: "pending" }],
    ["a rejected station", { reviewStatus: "rejected" }],
    ["a blocked station", { blocked: true }],
    ["a station an admin has suspended", { status: "suspended" }],
  ])("refuses %s", async (_label, extra) => {
    const station = await approvedStation(owner(), "Not visible", extra);
    const { account, agent } = signedIn();
    expect((await agent.put(`/favorites/${station.id}`)).status).toBe(404);
    expect(await FavoriteStation.countDocuments({ userId: account.id })).toBe(0);
  });

  it("refuses a station whose owner has no live plan, and lists it again when the plan is back", async () => {
    const ownerId = createAccount({ role: "owner", subscribed: false }).id;
    const station = await approvedStation(ownerId, "Owner not subscribed");
    const { agent } = signedIn();
    expect((await agent.put(`/favorites/${station.id}`)).status).toBe(404);
    plans.live.add(ownerId);
    await agent.put(`/favorites/${station.id}`).expect(200);
  });
});
