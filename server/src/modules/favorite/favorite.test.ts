/*
 * Integration tests for a driver's favorite stations: the real app over HTTP (Supertest) against a throwaway MongoDB.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, signedIn } = await setupIntegration("evspot_favorite_test");
const { FavoriteStation } = await import("./models/favorite.model.js");
const { Station } = await import("../station/models/station.model.js");

/** An approved station on the map, listed by a subscribed owner. */
async function approvedStation(ownerId: string, name: string, extra: object = {}) {
  return await Station.create({
    ownerId,
    code: `EVS-${Math.floor(Math.random() * 1e9)}`,
    name,
    address: "Somewhere in Kerala",
    providerType: "station_owner",
    latitude: 9.93,
    longitude: 76.26,
    connectors: [{ type: "CCS2", powerKw: 60 }],
    reviewStatus: "approved",
    ...extra,
  });
}

describe("favorites: who may save them", () => {
  it("needs a session", async () => {
    const res = await request(app).get("/favorites");
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, code: "UNAUTHENTICATED" });
  });

  it("is for drivers only: owners and admins are refused", async () => {
    const { account: owner, agent: ownerAgent } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Owner's own station");
    expect((await ownerAgent.get("/favorites")).status).toBe(403);
    expect((await ownerAgent.put(`/favorites/${station.id}`)).status).toBe(403);

    const { agent: admin } = await signedIn({ role: "admin" });
    expect((await admin.get("/favorites")).status).toBe(403);
  });
});

describe("favorites: save, list, remove", () => {
  it("starts empty", async () => {
    const { agent } = await signedIn();
    const res = await agent.get("/favorites").expect(200);
    expect(res.body.data).toEqual({ stationIds: [], stations: [] });
  });

  it("saves a station and lists it", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Kochi Central");
    const { agent } = await signedIn();

    const saved = await agent.put(`/favorites/${station.id}`);

    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ success: true });
    expect((await agent.get("/favorites")).body.data.stationIds).toEqual([station.id]);
  });

  it("saving the same station twice keeps one row", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Kochi Central");
    const { account, agent } = await signedIn();

    await agent.put(`/favorites/${station.id}`).expect(200);
    await agent.put(`/favorites/${station.id}`).expect(200);

    expect(await FavoriteStation.countDocuments({ userId: account.id, stationId: station.id })).toBe(1);
    expect((await agent.get("/favorites")).body.data.stationIds).toEqual([station.id]);
  });

  it("removes a station, and removing it again is still fine", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Kochi Central");
    const { agent } = await signedIn();
    await agent.put(`/favorites/${station.id}`).expect(200);

    expect((await agent.delete(`/favorites/${station.id}`)).status).toBe(200);
    expect((await agent.delete(`/favorites/${station.id}`)).status).toBe(200);

    expect((await agent.get("/favorites")).body.data.stationIds).toEqual([]);
  });

  it("keeps each driver's favorites to themselves", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Kochi Central");
    const { agent: asha } = await signedIn();
    const { agent: ravi } = await signedIn();

    await asha.put(`/favorites/${station.id}`).expect(200);

    expect((await ravi.get("/favorites")).body.data.stationIds).toEqual([]);
    // Ravi removing Asha's favorite does not touch it.
    await ravi.delete(`/favorites/${station.id}`).expect(200);
    expect((await asha.get("/favorites")).body.data.stationIds).toEqual([station.id]);
  });
});

describe("favorites: the saved stations themselves", () => {
  it("lists the details of each saved station, newest first, without owner details", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const older = await approvedStation(owner.id, "Older station");
    const newer = await approvedStation(owner.id, "Newer station");
    const { agent } = await signedIn();
    await agent.put(`/favorites/${older.id}`).expect(200);
    await agent.put(`/favorites/${newer.id}`).expect(200);

    const res = await agent.get("/favorites").expect(200);

    expect(res.body.data.stationIds).toEqual([newer.id, older.id]);
    expect(res.body.data.stations.map((s: { name: string }) => s.name)).toEqual(["Newer station", "Older station"]);
    expect(res.body.data.stations[0]).toMatchObject({ id: newer.id, name: "Newer station", latitude: 9.93, longitude: 76.26, connectors: [{ type: "CCS2", powerKw: 60 }] });
    expect(JSON.stringify(res.body)).not.toContain(owner.id);
  });

  it("keeps a station in the saved ids but leaves it out of the list once it is no longer bookable", async () => {
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Will be blocked");
    const { agent } = await signedIn();
    await agent.put(`/favorites/${station.id}`).expect(200);

    await Station.updateOne({ _id: station.id }, { blocked: true });
    const res = await agent.get("/favorites").expect(200);

    expect(res.body.data).toEqual({ stationIds: [station.id], stations: [] });
  });
});

describe("favorites: only stations a driver can see", () => {
  it.each([
    ["an unknown station", () => "64b7f0c2a1b2c3d4e5f6a7b8"],
    ["a malformed id", () => "not-an-id"],
  ])("answers 404 for %s and saves nothing", async (_label, idFor) => {
    const { account, agent } = await signedIn();

    const res = await agent.put(`/favorites/${idFor()}`);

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
    const { account: owner } = await signedIn({ role: "owner" });
    const station = await approvedStation(owner.id, "Not visible", extra);
    const { account, agent } = await signedIn();

    expect((await agent.put(`/favorites/${station.id}`)).status).toBe(404);
    expect(await FavoriteStation.countDocuments({ userId: account.id })).toBe(0);
  });

  it("refuses a station whose owner has no live subscription", async () => {
    const { account: owner } = await signedIn({ role: "owner", subscribed: false });
    const station = await approvedStation(owner.id, "Owner not subscribed");
    const { agent } = await signedIn();

    expect((await agent.put(`/favorites/${station.id}`)).status).toBe(404);
  });
});
