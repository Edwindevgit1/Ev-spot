/*
 * Integration tests for this server's copy of the stations: the station service sends every change, the owner is told
 * about reviews and blocks, and drivers see on the map only what the copy says they may. Managing stations is the
 * station service's (station-service/), and is tested there.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, env, createAccount, signedIn } = await setupIntegration("evspot_station_copy_test");
const { Station } = await import("./models/station.model.js");
const { NotificationOutbox } = await import("../user/models/notificationOutbox.model.js");

const newId = () => new mongoose.Types.ObjectId().toString();
const box = "76.2,9.9,76.4,10.1";
const key = { "x-evspot-service-key": env.internalServiceKey };

const stationOf = (ownerId: string, change: object = {}) => ({
  id: newId(),
  ownerId,
  code: "EVS-000001",
  name: "Copy Charger",
  address: "Marine Drive, Ernakulam",
  latitude: 9.98,
  longitude: 76.28,
  connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }],
  tariffPaisePerKwh: 1200,
  status: "available",
  providerType: "station_owner",
  reviewStatus: "pending",
  reviewNote: "",
  blocked: false,
  blockReason: "",
  createdAt: "2026-01-01T10:00:00.000Z",
  updatedAt: "2026-01-01T10:00:00.000Z",
  ...change,
});
const send = (body: object, headers: Record<string, string> = key) => request(app).post("/internal/stations/sync").set(headers).send(body);
const sync = async (station: object, version: number) => {
  const res = await send({ station, version });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data.outcome as string;
};
const told = async (ownerId: string) => (await NotificationOutbox.find({ userId: ownerId }).sort({ _id: 1 })).map((n) => n.title);

const reviewedAt = "2026-01-02T10:00:00.000Z";

describe("POST /internal/stations/sync", () => {
  it("is for services with the key only", async () => {
    const body = { station: stationOf(newId()), version: 1 };
    expect((await send(body, {})).status).toBe(401);
    expect((await send(body, { "x-evspot-service-key": "x".repeat(40) })).status).toBe(401);
    expect(await Station.countDocuments({ _id: body.station.id })).toBe(0);
  });

  it("stores the whole station, and replaces it with a newer version only", async () => {
    const station = stationOf(newId());
    expect(await sync(station, 1)).toBe("applied");
    const copy = await Station.findById(station.id);
    expect(copy).toMatchObject({ name: "Copy Charger", code: "EVS-000001", tariffPaisePerKwh: 1200, reviewStatus: "pending", syncVersion: 1 });
    expect(copy!.createdAt.toISOString()).toBe(station.createdAt);
    expect(await sync({ ...station, name: "Newer" }, 3)).toBe("applied");
    expect(await sync({ ...station, name: "Late" }, 2)).toBe("stale");
    expect(await sync({ ...station, name: "Again" }, 3)).toBe("stale");
    expect((await Station.findById(station.id))?.name).toBe("Newer");
  });

  it("removes a deleted station, and a late older change does not bring it back", async () => {
    const station = stationOf(newId());
    await sync(station, 1);
    expect((await send({ deletedId: station.id, version: 3 })).status).toBe(200);
    expect(await Station.findById(station.id)).toBeNull();
    expect((await send({ deletedId: station.id, version: 3 })).status).toBe(200);
    expect(await sync(station, 2)).toBe("stale");
    expect(await Station.findById(station.id)).toBeNull();
  });

  it("refuses a malformed change", async () => {
    const station = stationOf(newId());
    for (const bad of [{ station, version: 0 }, { station: { ...station, latitude: 95 }, version: 1 }, { station: { ...station, connectors: [] }, version: 1 }, { version: 1 }]) {
      expect((await send(bad)).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
  });
});

describe("what the owner is told", () => {
  it("each review decision, also the same one again, and nothing for edits", async () => {
    const ownerId = newId();
    const station = stationOf(ownerId);
    await sync(station, 1);
    expect(await told(ownerId)).toEqual([]);
    const corrected = { ...station, reviewStatus: "needs_correction", reviewNote: "Photo", reviewedAt };
    await sync(corrected, 2);
    // The owner edits: pending again, with the last review's time.
    await sync({ ...corrected, reviewStatus: "pending", reviewNote: "" }, 3);
    await sync({ ...corrected, reviewedAt: "2026-01-03T10:00:00.000Z" }, 4);
    await sync({ ...corrected, reviewStatus: "approved", reviewNote: "", reviewedAt: "2026-01-04T10:00:00.000Z" }, 5);
    expect(await told(ownerId)).toEqual(["Station needs correction", "Station needs correction", "Station approved"]);
  });

  it("a block with its reason, and the unblock, once each", async () => {
    const ownerId = newId();
    const station = stationOf(ownerId);
    await sync(station, 1);
    const blocked = { ...station, blocked: true, status: "suspended", blockReason: "Fake charger photos" };
    await sync(blocked, 2);
    await sync(blocked, 2);
    await sync({ ...blocked, name: "Renamed" }, 3);
    await sync(station, 4);
    expect(await told(ownerId)).toEqual(["Station blocked", "Station unblocked"]);
    expect((await NotificationOutbox.findOne({ userId: ownerId, title: "Station blocked" }))?.body).toContain("Reason: Fake charger photos");
  });
});

describe("approved stations on the driver map", () => {
  const names = async (agent: Awaited<ReturnType<typeof signedIn>>["agent"]) => (await agent.get(`/map/stations?bbox=${box}`)).body.data.map((s: { name: string }) => s.name);

  it("shows only approved, unblocked stations of a subscribed owner, with no owner or review details", async () => {
    const owner = await createAccount({ role: "owner" });
    const unsubscribed = await createAccount({ role: "owner", subscribed: false });
    const { agent } = await signedIn();
    const approved = stationOf(owner.id, { name: "Map Approved", reviewStatus: "approved", reviewedAt, status: "busy" });
    await sync(approved, 1);
    await sync(stationOf(owner.id, { name: "Map Pending" }), 1);
    await sync(stationOf(unsubscribed.id, { name: "Map Unsubscribed", reviewStatus: "approved", reviewedAt }), 1);

    const res = await agent.get(`/map/stations?bbox=${box}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: { name: string }) => s.name)).toEqual(["Map Approved"]);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(["address", "code", "connectors", "id", "latitude", "longitude", "name", "status", "tariffPaisePerKwh"]);
    expect(res.body.data[0].status).toBe("busy");

    await sync({ ...approved, blocked: true, status: "suspended", blockReason: "Fake listing" }, 2);
    expect(await names(agent)).toEqual([]);
    await sync(approved, 3);
    expect(await names(agent)).toEqual(["Map Approved"]);
    await send({ deletedId: approved.id, version: 4 });
    expect(await names(agent)).toEqual([]);
  });

  it("leaves out stations outside the box, refuses a bad box, and needs a session", async () => {
    const { agent } = await signedIn();
    expect((await agent.get("/map/stations?bbox=0,0,1,1")).body.data).toEqual([]);
    for (const bad of ["?bbox=abc", "?bbox=76,10,77,9", ""]) expect((await agent.get(`/map/stations${bad}`)).status, bad).toBe(400);
    expect((await request(app).get(`/map/stations?bbox=${box}`)).status).toBe(401);
  });
});

describe("managing stations", () => {
  it("is not served here any more", async () => {
    const { agent } = await signedIn({ role: "owner" });
    const admin = await signedIn({ role: "admin" });
    expect((await agent.get("/stations")).status).toBe(404);
    expect((await admin.agent.get("/admin/stations")).status).toBe(404);
  });
});
