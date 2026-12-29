/*
 * Integration tests for the station service: owners manage their own stations, admins review and block them. What
 * drivers see (map, favorites, nearby chargers) has tests of its own.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./utils/integration";

const { app, addresses, users, signedIn, Station } = await setupIntegration("evspot_station_service_test");

const station = {
  name: "Kochi Marina Charger",
  address: "Marine Drive, Ernakulam",
  latitude: 9.9816,
  longitude: 76.2791,
  connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }],
  providerType: "station_owner",
};
const nobody = "0".repeat(24);

const owner = signedIn({ role: "owner", email: "station-owner@example.test", phone: "9876543221" });
const other = signedIn({ role: "owner" });
const admin = signedIn({ role: "admin" });
const driver = signedIn({ role: "user" });

/** A new station of the main owner's. */
async function add(change: object = {}) {
  const res = await owner.agent.post("/stations").send({ ...station, ...change });
  expect(res.status).toBe(201);
  return res.body.data.station as { id: string; code: string; status: string };
}
const review = (id: string, body: object) => admin.agent.patch(`/admin/stations/${id}/review`).send(body);
const block = (id: string, reason = "Overcharging complaints") => admin.agent.patch(`/admin/stations/${id}/block`).send({ reason });
const unblock = (id: string) => admin.agent.patch(`/admin/stations/${id}/unblock`);
const mine = async (id: string) => (await owner.agent.get("/stations")).body.data.stations.find((s: { id: string }) => s.id === id);

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(addresses()).toEqual([
      "/admin/owners/:id",
      "/admin/stations",
      "/admin/stations/:id",
      "/admin/stations/:id/block",
      "/admin/stations/:id/changes",
      "/admin/stations/:id/review",
      "/admin/stations/:id/unblock",
      "/cars/:id/nearby-stations",
      "/favorites",
      "/favorites/:stationId",
      "/health",
      "/internal/station/:operation",
      "/map/route",
      "/map/stations",
      "/ready",
      "/stations",
      "/stations/:id",
      "/stations/:id/resubmit",
    ]);
  });

  it("answers anything else with JSON 404", async () => {
    expect((await request(app).get("/map/everything")).body.code).toBe("NOT_FOUND");
  });
});

describe("owners list and add their own", () => {
  it("is for signed-in owners only", async () => {
    expect((await request(app).get("/stations")).status).toBe(401);
    expect((await driver.agent.get("/stations")).status).toBe(403);
    expect((await driver.agent.post("/stations").send(station)).status).toBe(403);
  });

  it("lets a pending owner see an empty list but not add a station until approved", async () => {
    const pending = signedIn({ role: "owner", ownerStatus: "pending" });
    expect((await pending.agent.get("/stations")).body.data.stations).toEqual([]);
    const res = await pending.agent.post("/stations").send(station);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/approved/);
  });

  it("asks an approved owner without a plan to take one first", async () => {
    const unpaid = signedIn({ role: "owner", subscribed: false });
    const res = await unpaid.agent.post("/stations").send(station);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/subscription plan/);
    expect((await unpaid.agent.get("/stations")).body.data.stations).toEqual([]);
  });

  it("lets an approved owner add a station and see only their own", async () => {
    const res = await owner.agent.post("/stations").send(station);
    expect(res.status).toBe(201);
    expect(res.body.data.station).toMatchObject({
      name: station.name,
      status: "available",
      reviewStatus: "pending",
      providerType: "station_owner",
      tariffPaisePerKwh: 1000,
      connectors: station.connectors,
    });
    expect(res.body.data.station.ownerId).toBeUndefined();
    await other.agent.post("/stations").send({ ...station, name: "Someone Else's Charger" });
    expect((await owner.agent.get("/stations")).body.data.stations.map((s: { name: string }) => s.name)).toEqual([station.name]);
  });

  it("rejects bad input and unknown fields", async () => {
    for (const bad of [{ connectors: [{ type: "Plug X" }] }, { latitude: 91 }, { connectors: [] }, { ownerId: "abc" }, { providerType: undefined }, { reviewStatus: "approved" }]) {
      expect((await owner.agent.post("/stations").send({ ...station, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("gives every new station a unique EVS code, in order", async () => {
    const a = (await add({ name: "Code One" })).code;
    const b = (await add({ name: "Code Two" })).code;
    expect(a).toMatch(/^EVS-\d{6}$/);
    expect(Number(b.slice(4))).toBe(Number(a.slice(4)) + 1);
  });

  it("refuses a blocked owner, and says so", async () => {
    const blocked = signedIn({ role: "owner", blocked: true });
    const res = await blocked.agent.get("/stations");
    expect([res.status, res.body.code]).toEqual([403, "ACCOUNT_BLOCKED"]);
  });

  it("answers 503, not 'signed out', while the user service is down", async () => {
    users.down = true;
    const res = await owner.agent.get("/stations");
    users.down = false;
    expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
  });
});

describe("owners edit their own", () => {
  it("changes only the fields sent", async () => {
    const { id } = await add();
    const res = await owner.agent.patch(`/stations/${id}`).send({ status: "busy", name: "Renamed Charger" });
    expect(res.status).toBe(200);
    expect(res.body.data.station).toMatchObject({ name: "Renamed Charger", status: "busy", address: station.address, connectors: station.connectors });
  });

  it("returns 404 for another owner's station and for a malformed id, and 403 to a pending owner", async () => {
    const { id } = await add();
    expect((await other.agent.patch(`/stations/${id}`).send({ status: "offline" })).status).toBe(404);
    expect((await owner.agent.patch("/stations/not-an-id").send({ status: "offline" })).status).toBe(404);
    owner.account.ownerStatus = "pending";
    const res = await owner.agent.patch(`/stations/${id}`).send({ status: "available" });
    owner.account.ownerStatus = "approved";
    expect(res.status).toBe(403);
  });

  it("validates the changed fields", async () => {
    const { id } = await add();
    for (const bad of [{ latitude: 91 }, { connectors: [] }, { status: "broken" }, { status: "suspended" }, { ownerId: "abc" }]) {
      expect((await owner.agent.patch(`/stations/${id}`).send(bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("keeps an approved station as it is while changed details wait, but applies availability and price at once", async () => {
    const { id } = await add();
    await review(id, { decision: "approved" });
    const same = await owner.agent.patch(`/stations/${id}`).send({ address: station.address, connectors: station.connectors });
    expect(same.body.data.station.reviewStatus).toBe("approved");
    const busy = await owner.agent.patch(`/stations/${id}`).send({ status: "busy", tariffPaisePerKwh: 1200 });
    expect(busy.body.data.station).toMatchObject({ status: "busy", tariffPaisePerKwh: 1200, reviewStatus: "approved" });
    for (const bad of [50, 10001, 12.5, "12"]) expect((await owner.agent.patch(`/stations/${id}`).send({ tariffPaisePerKwh: bad })).status, `rejects ${bad}`).toBe(400);
    const moved = await owner.agent.patch(`/stations/${id}`).send({ address: "Marine Drive, Ernakulam, Gate 2" });
    expect(moved.body.data.station).toMatchObject({ reviewStatus: "approved", address: station.address, pendingChange: { address: "Marine Drive, Ernakulam, Gate 2" } });
  });
});

describe("changes to an approved station", () => {
  const approved = async () => {
    const { id } = await add();
    await review(id, { decision: "approved" });
    return id;
  };
  const decide = (id: string, body: object) => admin.agent.patch(`/admin/stations/${id}/changes`).send(body);
  const edit = async (id: string, body: object) => (await owner.agent.patch(`/stations/${id}`).send(body)).body.data.station;

  it("lists only what differs, keeps drivers on the old details, and applies them once approved", async () => {
    const id = await approved();
    const { pendingChange } = await edit(id, { ...station, name: "New Name" });
    expect(pendingChange).toEqual({ name: "New Name", submittedAt: expect.any(String) });
    const queue = (await admin.agent.get("/admin/stations?status=pending")).body.data.stations;
    expect(queue.find((s: { id: string }) => s.id === id)).toMatchObject({ name: station.name, pendingChange });
    const res = await decide(id, { decision: "approved", submittedAt: pendingChange.submittedAt });
    expect(res.status).toBe(200);
    expect(res.body.data.station).toMatchObject({ name: "New Name", reviewStatus: "approved" });
    expect(res.body.data.station.pendingChange).toBeUndefined();
    expect(res.body.data.station.reviewHistory[0]).toMatchObject({ decision: "approved", change: true });
  });

  it("keeps the old details when rejected, which needs a note", async () => {
    const id = await approved();
    const { pendingChange } = await edit(id, { latitude: 10.5 });
    expect((await decide(id, { decision: "rejected", submittedAt: pendingChange.submittedAt })).status).toBe(400);
    const res = await decide(id, { decision: "rejected", submittedAt: pendingChange.submittedAt, note: "Wrong spot" });
    expect(res.body.data.station).toMatchObject({ latitude: station.latitude, reviewStatus: "approved", changeRejectionNote: "Wrong spot" });
    expect(res.body.data.station.pendingChange).toBeUndefined();
  });

  it("refuses to approve what the owner has since replaced, and drops a change that is undone", async () => {
    const id = await approved();
    const first = (await edit(id, { name: "First" })).pendingChange;
    await new Promise((r) => setTimeout(r, 5));
    await edit(id, { name: "Second" });
    expect((await decide(id, { decision: "approved", submittedAt: first.submittedAt })).status).toBe(409);
    expect((await mine(id)).name).toBe(station.name);
    expect((await review(id, { decision: "needs_correction", note: "x" })).status).toBe(409);
    expect((await edit(id, { name: station.name })).pendingChange).toBeUndefined();
  });

  it("is for admins only", async () => {
    const id = await approved();
    const { pendingChange } = await edit(id, { name: "Mine" });
    expect((await owner.agent.patch(`/admin/stations/${id}/changes`).send({ decision: "approved", submittedAt: pendingChange.submittedAt })).status).toBe(403);
  });
});

describe("admins review each station", () => {
  it("is for admins only", async () => {
    const { id } = await add();
    expect((await owner.agent.get("/admin/stations")).status).toBe(403);
    expect((await owner.agent.get(`/admin/stations/${id}`)).status).toBe(403);
    expect((await owner.agent.patch(`/admin/stations/${id}/block`).send({ reason: "Overcharging complaints" })).status).toBe(403);
  });

  it("lists the review queue, filtered by status, with each owner's details", async () => {
    const res = await admin.agent.get("/admin/stations?status=pending");
    expect(res.status).toBe(200);
    expect(res.body.data.stations.length).toBeGreaterThan(0);
    expect(res.body.data.stations.every((s: { reviewStatus: string; pendingChange?: object }) => s.reviewStatus === "pending" || !!s.pendingChange)).toBe(true);
    expect(res.body.data.stations[0].owner).toMatchObject({ email: "station-owner@example.test", phone: "9876543221", blocked: false });
    expect((await admin.agent.get("/admin/stations?status=bogus")).status).toBe(400);
  });

  it("asks for a note to reject or ask for a correction", async () => {
    const { id } = await add();
    expect((await review(id, { decision: "rejected" })).status).toBe(400);
    expect((await review(id, { decision: "needs_correction", note: "  " })).status).toBe(400);
    expect((await review(id, { decision: "maybe" })).status).toBe(400);
  });

  it("answers with the whole admin view, keeps every decision newest first, and the owner sees the note", async () => {
    const { id } = await add();
    const first = await review(id, { decision: "needs_correction", note: "First note: photo missing." });
    expect(first.body.data.station.owner.email).toBe("station-owner@example.test");
    expect((await mine(id)).reviewNote).toBe("First note: photo missing.");
    await review(id, { decision: "needs_correction", note: "Second note: specs unclear." });
    const approved = await review(id, { decision: "approved" });
    expect(approved.body.data.station.reviewNote).toBeUndefined();
    const history = (await admin.agent.get(`/admin/stations/${id}`)).body.data.station.reviewHistory;
    expect(history.map((h: { decision: string; note?: string }) => [h.decision, h.note])).toEqual([
      ["approved", undefined],
      ["needs_correction", "Second note: specs unclear."],
      ["needs_correction", "First note: photo missing."],
    ]);
  });

  it("returns 404 for an unknown station", async () => {
    expect((await admin.agent.get(`/admin/stations/${nobody}`)).status).toBe(404);
    expect((await review(nobody, { decision: "approved" })).status).toBe(404);
    expect((await block(nobody)).status).toBe(404);
  });
});

describe("a blocked station is suspended", () => {
  it("needs a reason, shows it to the owner, and restores the owner's status on unblock", async () => {
    const { id } = await add({ status: "busy" });
    expect((await admin.agent.patch(`/admin/stations/${id}/block`)).status).toBe(400);
    expect((await block(id, "  x ")).status).toBe(400);
    const blocked = await block(id, "  Fake charger photos  ");
    expect(blocked.body.data.station).toMatchObject({ blocked: true, status: "suspended", blockReason: "Fake charger photos" });
    expect(await mine(id)).toMatchObject({ blocked: true, status: "suspended", blockReason: "Fake charger photos" });
    const back = await unblock(id);
    expect(back.body.data.station).toMatchObject({ blocked: false, status: "busy" });
    expect(back.body.data.station.blockReason).toBeUndefined();
  });

  it("keeps a status the owner picks while blocked for after the unblock", async () => {
    const { id } = await add();
    await block(id);
    const res = await owner.agent.patch(`/stations/${id}`).send({ status: "offline" });
    expect(res.body.data.station.status).toBe("suspended");
    expect((await unblock(id)).body.data.station.status).toBe("offline");
  });

  it("cannot be deleted until an admin unblocks it", async () => {
    const { id } = await add();
    await block(id);
    expect((await owner.agent.delete(`/stations/${id}`)).status).toBe(409);
    expect(await mine(id)).toBeDefined();
    await unblock(id);
    expect((await owner.agent.delete(`/stations/${id}`)).status).toBe(200);
  });
});

describe("sending a station back for review", () => {
  it("clears the note, changes nothing else and keeps the history", async () => {
    const { id } = await add({ name: "Resubmit Charger" });
    await review(id, { decision: "needs_correction", note: "Add a clearer address." });
    expect((await other.agent.post(`/stations/${id}/resubmit`)).status).toBe(404);
    const res = await owner.agent.post(`/stations/${id}/resubmit`);
    expect(res.status).toBe(200);
    expect(res.body.data.station).toMatchObject({ reviewStatus: "pending", name: "Resubmit Charger" });
    expect(res.body.data.station.reviewNote).toBeUndefined();
    expect((await admin.agent.get(`/admin/stations/${id}`)).body.data.station.reviewHistory).toHaveLength(1);
    expect((await owner.agent.post(`/stations/${id}/resubmit`)).status).toBe(409);
  });

  it("closes a rejected application: no edit, no resubmit, but a new application is accepted", async () => {
    const { id } = await add({ name: "Closed Charger" });
    await review(id, { decision: "rejected", note: "Not a charging site." });
    expect((await owner.agent.patch(`/stations/${id}`).send({ name: "Closed Charger 2" })).status).toBe(409);
    expect((await owner.agent.post(`/stations/${id}/resubmit`)).status).toBe(409);
    expect((await add({ name: "Closed Charger" })).id).not.toBe(id);
  });
});

describe("owners delete their own", () => {
  it("removes it, and only for its owner", async () => {
    const { id } = await add();
    expect((await other.agent.delete(`/stations/${id}`)).status).toBe(404);
    expect((await driver.agent.delete(`/stations/${id}`)).status).toBe(403);
    const res = await owner.agent.delete(`/stations/${id}`);
    expect([res.status, res.body.data.id]).toEqual([200, id]);
    expect(await mine(id)).toBeUndefined();
    expect((await admin.agent.get(`/admin/stations/${id}`)).status).toBe(404);
    expect(await Station.findById(id)).toBeNull();
    expect((await owner.agent.delete(`/stations/${id}`)).status).toBe(404);
  });
});

describe("the admin's page for one owner", () => {
  it("has the owner's details and every station they listed", async () => {
    const res = await admin.agent.get(`/admin/owners/${owner.account.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.owner).toEqual({
      id: owner.account.id,
      name: owner.account.name,
      email: owner.account.email,
      phone: "9876543221",
      ownerStatus: "approved",
      blocked: false,
      createdAt: owner.account.createdAt,
    });
    expect(res.body.data.stations.length).toBe(await Station.countDocuments({ ownerId: new mongoose.Types.ObjectId(owner.account.id) }));
    expect((await owner.agent.get(`/admin/owners/${owner.account.id}`)).status).toBe(403);
  });

  it("is 404 for a malformed id, an unknown id and an account that is not an owner", async () => {
    for (const id of ["not-an-id", nobody, driver.account.id]) expect((await admin.agent.get(`/admin/owners/${id}`)).status, id).toBe(404);
  });
});
