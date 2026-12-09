import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";
import { subscribeOwner } from "../../test/integration.js";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_station_test";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("../auth/models/user/user.model.js");
const { Station } = await import("./models/station.model.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("../auth/services/auth/token.service.js");

let base = "";
let server: import("node:http").Server;
beforeAll(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const tokens = new TokenService(jwtConfig);
const as =
  (id: string, role: "user" | "owner" | "admin") =>
  (path: string, method = "GET", body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", cookie: `ev_${id}_access=${tokens.generateAccessToken({ userId: id, role })}`, "x-session-role": id },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

const station = {
  name: "Kochi Marina Charger",
  address: "Marine Drive, Ernakulam",
  latitude: 9.9816,
  longitude: 76.2791,
  connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }],
  providerType: "station_owner",
};

describe("stations: owners list and add their own", () => {
  it("is for owners only", async () => {
    assert.equal((await fetch(base + "/stations")).status, 401);
    const driver = await User.create({ name: "Dee", email: "station-driver@example.test", passwordHash: "x", role: "user", emailVerified: true });
    assert.equal((await as(driver.id, "user")("/stations")).status, 403);
    assert.equal((await as(driver.id, "user")("/stations", "POST", station)).status, 403);
  });

  it("lets a pending owner see an empty list but not add a station until approved", async () => {
    const pending = await User.create({
      name: "Pending Owner",
      email: "station-pending@example.test",
      passwordHash: "x",
      role: "owner",
      ownerStatus: "pending",
      phone: "9876543220",
      emailVerified: true,
    });
    const call = as(pending.id, "owner");
    assert.deepEqual((await call("/stations")).json.data.stations, []);
    const r = await call("/stations", "POST", station);
    assert.equal(r.status, 403);
    assert.match(r.json.message, /approved/);
  });

  it("lets an approved owner add a station and see only their own", async () => {
    const owner = await User.create({ name: "Kochi Owner", email: "station-owner@example.test", passwordHash: "x", role: "owner", ownerStatus: "approved", phone: "9876543221", emailVerified: true });
    const other = await User.create({ name: "Other Owner", email: "station-other@example.test", passwordHash: "x", role: "owner", ownerStatus: "approved", phone: "9876543222", emailVerified: true });
    await subscribeOwner(owner._id);
    await subscribeOwner(other._id);
    const call = as(owner.id, "owner");

    const created = await call("/stations", "POST", station);
    assert.equal(created.status, 201);
    assert.equal(created.json.data.station.name, station.name);
    assert.equal(created.json.data.station.status, "available");
    assert.deepEqual(created.json.data.station.connectors, station.connectors);
    assert.equal(created.json.data.station.ownerId, undefined, "owner id is not sent back");

    await as(other.id, "owner")("/stations", "POST", { ...station, name: "Someone Else's Charger" });
    const list = await call("/stations");
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.json.data.stations.map((s: { name: string }) => s.name),
      [station.name],
    );
  });

  it("rejects bad input: unknown connector, out-of-range location, no connectors, unknown fields", async () => {
    const owner = await User.findOne({ email: "station-owner@example.test" });
    const call = as(owner!.id, "owner");
    assert.equal((await call("/stations", "POST", { ...station, connectors: [{ type: "Plug X" }] })).status, 400);
    assert.equal((await call("/stations", "POST", { ...station, latitude: 91 })).status, 400);
    assert.equal((await call("/stations", "POST", { ...station, connectors: [] })).status, 400);
    assert.equal((await call("/stations", "POST", { ...station, ownerId: "abc" })).status, 400);
  });

  it("refuses a blocked owner's stations", async () => {
    const blocked = await User.create({
      name: "Blocked Owner",
      email: "station-blocked@example.test",
      passwordHash: "x",
      role: "owner",
      ownerStatus: "approved",
      blocked: true,
      phone: "9876543223",
      emailVerified: true,
    });
    const r = await as(blocked.id, "owner")("/stations");
    assert.equal(r.status, 403);
    assert.equal(r.json.code, "ACCOUNT_BLOCKED");
  });
});

describe("stations: owners edit their own", () => {
  const findStation = (name: string) => Station.findOne({ name });

  it("lets an approved owner change only the fields sent", async () => {
    const owner = await User.findOne({ email: "station-owner@example.test" });
    const mine = await findStation(station.name);
    const r = await as(owner!.id, "owner")(`/stations/${mine!.id}`, "PATCH", { status: "busy", name: "Kochi Marina Charger 2" });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.name, "Kochi Marina Charger 2");
    assert.equal(r.json.data.station.status, "busy");
    assert.equal(r.json.data.station.address, station.address, "unsent fields stay as they were");
    assert.deepEqual(r.json.data.station.connectors, station.connectors);
  });

  it("returns 404 for another owner's station, and for a malformed id", async () => {
    const other = await User.findOne({ email: "station-other@example.test" });
    const mine = await findStation("Kochi Marina Charger 2");
    assert.equal((await as(other!.id, "owner")(`/stations/${mine!.id}`, "PATCH", { status: "offline" })).status, 404);
    const owner = await User.findOne({ email: "station-owner@example.test" });
    assert.equal((await as(owner!.id, "owner")(`/stations/not-an-id`, "PATCH", { status: "offline" })).status, 404);
  });

  it("validates the changed fields and rejects unknown ones", async () => {
    const owner = await User.findOne({ email: "station-owner@example.test" });
    const mine = await findStation("Kochi Marina Charger 2");
    const call = as(owner!.id, "owner");
    assert.equal((await call(`/stations/${mine!.id}`, "PATCH", { latitude: 91 })).status, 400);
    assert.equal((await call(`/stations/${mine!.id}`, "PATCH", { connectors: [] })).status, 400);
    assert.equal((await call(`/stations/${mine!.id}`, "PATCH", { status: "broken" })).status, 400);
    assert.equal((await call(`/stations/${mine!.id}`, "PATCH", { ownerId: "abc" })).status, 400);
  });

  it("does not let a pending owner edit, even their own station", async () => {
    const owner = await User.findOne({ email: "station-owner@example.test" });
    const mine = await findStation("Kochi Marina Charger 2");
    await User.updateOne({ _id: owner!._id }, { ownerStatus: "pending" });
    const r = await as(owner!.id, "owner")(`/stations/${mine!.id}`, "PATCH", { status: "available" });
    assert.equal(r.status, 403);
    await User.updateOne({ _id: owner!._id }, { ownerStatus: "approved" });
  });
});

describe("stations: admin reviews each station profile", () => {
  const admin = () => User.findOne({ role: "admin" });
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");
  const adminCall = async () => {
    if (!(await admin())) await User.create({ name: "Review Admin", email: "station-reviewer@example.test", passwordHash: "x", role: "admin", emailVerified: true });
    return as((await admin())!.id, "admin");
  };

  it("starts a new station as pending review", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Review Charger One" });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.station.reviewStatus, "pending");
    assert.equal(created.json.data.station.providerType, "station_owner");
  });

  it("gives every new station a unique EVS code, in order", async () => {
    const first = await (await ownerCall())("/stations", "POST", { ...station, name: "Code Charger One" });
    const second = await (await ownerCall())("/stations", "POST", { ...station, name: "Code Charger Two" });
    const a = first.json.data.station.code as string;
    const b = second.json.data.station.code as string;
    assert.match(a, /^EVS-\d{6}$/);
    assert.match(b, /^EVS-\d{6}$/);
    assert.equal(Number(b.slice(4)), Number(a.slice(4)) + 1);
  });

  it("requires a provider type", async () => {
    const r = await (await ownerCall())("/stations", "POST", { ...station, name: "No Provider", providerType: undefined });
    assert.equal(r.status, 400);
  });

  it("keeps admin review for admins only", async () => {
    assert.equal((await (await ownerCall())("/admin/stations")).status, 403);
  });

  it("lists the review queue, filtered by status", async () => {
    const r = await (await adminCall())("/admin/stations?status=pending");
    assert.equal(r.status, 200);
    assert.ok(r.json.data.stations.length >= 1);
    assert.ok(r.json.data.stations.every((s: { reviewStatus: string }) => s.reviewStatus === "pending"));
    assert.equal(r.json.data.stations[0].owner.email, "station-owner@example.test");
    assert.equal((await (await adminCall())("/admin/stations?status=bogus")).status, 400);
  });

  it("asks for a note when the admin rejects or asks for a correction", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const call = await adminCall();
    assert.equal((await call(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "rejected" })).status, 400);
    assert.equal((await call(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "needs_correction", note: "  " })).status, 400);
    assert.equal((await call(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "maybe" })).status, 400);
  });

  it("records a correction request with its note, and the owner sees it", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const r = await (await adminCall())(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "needs_correction", note: "Upload a clearer charger photo." });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.reviewStatus, "needs_correction");
    const mineList = await (await ownerCall())("/stations");
    const seen = mineList.json.data.stations.find((s: { name: string }) => s.name === "Review Charger One");
    assert.equal(seen.reviewNote, "Upload a clearer charger photo.");
  });

  it("approves a station, and approval clears the note", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const r = await (await adminCall())(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "approved" });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.reviewStatus, "approved");
    assert.equal(r.json.data.station.reviewNote, undefined);
  });

  it("answers a review with the full admin view (owner and decision history), which the review page shows next", async () => {
    // Regression: the review page read station.owner.name from this answer, and went blank when it was missing.
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Review Charger History" });
    const r = await (await adminCall())(`/admin/stations/${created.json.data.station.id}/review`, "PATCH", { decision: "needs_correction", note: "Add the charger's power." });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.reviewStatus, "needs_correction");
    assert.equal(r.json.data.station.owner.email, "station-owner@example.test");
    assert.equal(r.json.data.station.reviewHistory[0].decision, "needs_correction");
    assert.equal(r.json.data.station.reviewHistory[0].note, "Add the charger's power.");
  });

  it("sends an approved station back to pending when its details change", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const r = await (await ownerCall())(`/stations/${mine!.id}`, "PATCH", { address: "Marine Drive, Ernakulam, Gate 2" });
    assert.equal(r.json.data.station.reviewStatus, "pending");
  });

  it("does not send a station back to pending for availability alone, or for re-saving the same details", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    await (
      await adminCall()
    )(`/admin/stations/${mine!.id}/review`, "PATCH", { decision: "approved" });
    const call = await ownerCall();
    const same = await call(`/stations/${mine!.id}`, "PATCH", { address: "Marine Drive, Ernakulam, Gate 2", connectors: [{ type: "CCS2", powerKw: 60 }, { type: "Type 2" }] });
    assert.equal(same.json.data.station.reviewStatus, "approved");
    const busy = await call(`/stations/${mine!.id}`, "PATCH", { status: "busy" });
    assert.equal(busy.json.data.station.status, "busy");
    assert.equal(busy.json.data.station.reviewStatus, "approved");
  });

  it("gives every station a price per kWh: 10 rupees by default, chosen by the owner, and changing it needs no new review", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const call = await ownerCall();
    const listed = (await call("/stations")).json.data.stations.find((s: { name: string }) => s.name === "Review Charger One");
    assert.equal(listed.tariffPaisePerKwh, 1000, "a station that sets none charges 10 rupees per kWh");
    // Between 1 and 100 rupees, in whole paise.
    for (const bad of [50, 10001, 12.5, "12"]) assert.equal((await call(`/stations/${mine!.id}`, "PATCH", { tariffPaisePerKwh: bad })).status, 400, `rejects ${bad}`);
    const r = await call(`/stations/${mine!.id}`, "PATCH", { tariffPaisePerKwh: 1200 });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.tariffPaisePerKwh, 1200);
    assert.equal(r.json.data.station.reviewStatus, "approved", "a new price does not send the station back for review");
  });

  it("gives the admin one station with its owner's contact details", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const r = await (await adminCall())(`/admin/stations/${mine!.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.name, "Review Charger One");
    assert.equal(r.json.data.station.owner.email, "station-owner@example.test");
    assert.equal(r.json.data.station.owner.phone, "9876543221");
    assert.equal((await (await ownerCall())(`/admin/stations/${mine!.id}`)).status, 403);
    assert.equal((await (await adminCall())(`/admin/stations/${"0".repeat(24)}`)).status, 404);
  });

  it("returns 404 when the admin reviews an unknown station", async () => {
    const r = await (await adminCall())(`/admin/stations/${"0".repeat(24)}/review`, "PATCH", { decision: "approved" });
    assert.equal(r.status, 404);
  });
});

describe("stations: approved stations on the driver map", () => {
  let driverId: string | undefined;
  const driverCall = async () => {
    driverId ??= (await User.create({ name: "Map Driver", email: "station-map-driver@example.test", passwordHash: "x", role: "user", emailVerified: true })).id;
    return as(driverId, "user");
  };
  // bbox is west,south,east,north: longitude first, then latitude.
  const box = "76.2,9.9,76.4,10.1";

  it("shows only approved stations inside the box, with no owner details", async () => {
    const r = await (await driverCall())(`/map/stations?bbox=${box}`);
    assert.equal(r.status, 200);
    const names = r.json.data.map((s: { name: string }) => s.name);
    assert.ok(names.includes("Review Charger One"), "approved station is shown");
    assert.ok(!names.includes("Kochi Marina Charger 2"), "pending or changed station is not shown");
    const one = r.json.data.find((s: { name: string }) => s.name === "Review Charger One");
    assert.equal(one.ownerId, undefined);
    assert.equal(one.owner, undefined);
    assert.equal(one.reviewNote, undefined);
    assert.equal(one.status, "busy");
  });

  it("leaves out approved stations outside the box", async () => {
    const r = await (await driverCall())("/map/stations?bbox=0,0,1,1");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data, []);
  });

  it("rejects a bad or upside-down box", async () => {
    const call = await driverCall();
    assert.equal((await call("/map/stations?bbox=abc")).status, 400);
    assert.equal((await call("/map/stations?bbox=76,10,77,9")).status, 400, "south above north");
    assert.equal((await call("/map/stations")).status, 400);
  });

  it("needs a signed-in account", async () => {
    assert.equal((await fetch(base + `/map/stations?bbox=${box}`)).status, 401);
  });
});

describe("stations: review notes history and admin block", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");
  const driverCall = async () => as((await User.findOne({ email: "station-map-driver@example.test" }))!.id, "user");
  const box = "76.2,9.9,76.4,10.1";

  it("keeps every decision and note, newest first in the admin view", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "History Charger" });
    const id = created.json.data.station.id;
    const admin = await adminCall();
    await admin(`/admin/stations/${id}/review`, "PATCH", { decision: "needs_correction", note: "First note: photo missing." });
    await admin(`/admin/stations/${id}/review`, "PATCH", { decision: "needs_correction", note: "Second note: specs unclear." });
    await admin(`/admin/stations/${id}/review`, "PATCH", { decision: "approved" });
    const r = await admin(`/admin/stations/${id}`);
    const history = r.json.data.station.reviewHistory;
    assert.deepEqual(
      history.map((h: { decision: string }) => h.decision),
      ["approved", "needs_correction", "needs_correction"],
    );
    assert.equal(history[0].note, undefined, "approval has no note");
    assert.equal(history[1].note, "Second note: specs unclear.");
    assert.equal(history[2].note, "First note: photo missing.");
  });

  it("lets an admin block and unblock a station, admins only", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    assert.equal((await (await ownerCall())(`/admin/stations/${mine!.id}/block`, "PATCH", { reason: "Overcharging complaints" })).status, 403);
    const blocked = await (await adminCall())(`/admin/stations/${mine!.id}/block`, "PATCH", { reason: "Overcharging complaints" });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.json.data.station.blocked, true);
    const unblocked = await (await adminCall())(`/admin/stations/${mine!.id}/unblock`, "PATCH");
    assert.equal(unblocked.json.data.station.blocked, false);
  });

  it("hides a blocked station from drivers, and shows it again once unblocked", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const names = async () => (await (await driverCall())(`/map/stations?bbox=${box}`)).json.data.map((s: { name: string }) => s.name);
    assert.ok((await names()).includes("Review Charger One"));
    await (
      await adminCall()
    )(`/admin/stations/${mine!.id}/block`, "PATCH", { reason: "Overcharging complaints" });
    assert.ok(!(await names()).includes("Review Charger One"), "blocked station is hidden");
    await (
      await adminCall()
    )(`/admin/stations/${mine!.id}/unblock`, "PATCH");
    assert.ok((await names()).includes("Review Charger One"), "unblocked station is back");
  });

  it("tells the owner the station is blocked, and reports the block to the owner's own list", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    await (
      await adminCall()
    )(`/admin/stations/${mine!.id}/block`, "PATCH", { reason: "Overcharging complaints" });
    const list = await (await ownerCall())("/stations");
    assert.equal(list.json.data.stations.find((s: { name: string }) => s.name === "Review Charger One").blocked, true);
    await (
      await adminCall()
    )(`/admin/stations/${mine!.id}/unblock`, "PATCH");
  });

  it("returns 404 when blocking an unknown station", async () => {
    assert.equal((await (await adminCall())(`/admin/stations/${"0".repeat(24)}/block`, "PATCH", { reason: "Overcharging complaints" })).status, 404);
  });
});

describe("stations: owner sends a station back for review", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");

  it("sends a rejected station back to pending with its details unchanged and the note cleared", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Resubmit Charger" });
    const id = created.json.data.station.id;
    await (
      await adminCall()
    )(`/admin/stations/${id}/review`, "PATCH", { decision: "needs_correction", note: "Add a clearer address." });

    const r = await (await ownerCall())(`/stations/${id}/resubmit`, "POST");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.reviewStatus, "pending");
    assert.equal(r.json.data.station.reviewNote, undefined, "the note is cleared on resubmit");
    assert.equal(r.json.data.station.name, "Resubmit Charger", "details are not changed");
    const admin = await (await adminCall())(`/admin/stations/${id}`);
    assert.deepEqual(
      admin.json.data.station.reviewHistory.map((h: { decision: string }) => h.decision),
      ["needs_correction"],
      "the history keeps the correction request",
    );
  });

  it("refuses to resubmit a station that is not rejected or needing correction", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Pending Resubmit Charger" });
    const r = await (await ownerCall())(`/stations/${created.json.data.station.id}/resubmit`, "POST");
    assert.equal(r.status, 409);
  });

  it("returns 404 for another owner's station, and does not let a pending owner resubmit", async () => {
    const mine = await Station.findOne({ name: "Resubmit Charger" });
    const other = await User.findOne({ email: "station-other@example.test" });
    assert.equal((await as(other!.id, "owner")(`/stations/${mine!.id}/resubmit`, "POST")).status, 404);
    const owner = await User.findOne({ email: "station-owner@example.test" });
    await User.updateOne({ _id: owner!._id }, { ownerStatus: "pending" });
    assert.equal((await as(owner!.id, "owner")(`/stations/${mine!.id}/resubmit`, "POST")).status, 403);
    await User.updateOne({ _id: owner!._id }, { ownerStatus: "approved" });
  });
});

describe("stations: a blocked station is suspended", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");

  it("sets the station to suspended on block, and restores the owner's status on unblock", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Suspend Charger", status: "busy" });
    const id = created.json.data.station.id;
    await (
      await adminCall()
    )(`/admin/stations/${id}/review`, "PATCH", { decision: "approved" });

    const blocked = await (await adminCall())(`/admin/stations/${id}/block`, "PATCH", { reason: "Overcharging complaints" });
    assert.equal(blocked.json.data.station.status, "suspended");
    assert.equal((await ownerCall().then((c) => c("/stations"))).json.data.stations.find((s: { id: string }) => s.id === id).status, "suspended");

    const unblocked = await (await adminCall())(`/admin/stations/${id}/unblock`, "PATCH");
    assert.equal(unblocked.json.data.station.status, "busy", "the owner's status comes back");
  });

  it("keeps a status the owner picks while blocked for after the unblock, and does not let it override suspended", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Suspend Pick Charger", status: "available" });
    const id = created.json.data.station.id;
    await (
      await adminCall()
    )(`/admin/stations/${id}/review`, "PATCH", { decision: "approved" });
    await (
      await adminCall()
    )(`/admin/stations/${id}/block`, "PATCH", { reason: "Overcharging complaints" });

    const r = await (await ownerCall())(`/stations/${id}`, "PATCH", { status: "offline" });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.station.status, "suspended");

    const unblocked = await (await adminCall())(`/admin/stations/${id}/unblock`, "PATCH");
    assert.equal(unblocked.json.data.station.status, "offline");
  });

  it("does not let an owner set suspended themselves", async () => {
    const mine = await Station.findOne({ name: "Suspend Charger" });
    assert.equal((await (await ownerCall())(`/stations/${mine!.id}`, "PATCH", { status: "suspended" })).status, 400);
  });
});

describe("stations: admin gives a reason for blocking", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");

  it("refuses a block without a reason, or with a reason that is too short", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const admin = await adminCall();
    assert.equal((await admin(`/admin/stations/${mine!.id}/block`, "PATCH")).status, 400);
    assert.equal((await admin(`/admin/stations/${mine!.id}/block`, "PATCH", { reason: "  x " })).status, 400);
    assert.equal((await Station.findById(mine!.id))!.blocked, false, "a refused block changes nothing");
  });

  it("saves the reason with the block, shows it to the owner, and clears it on unblock", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Reason Charger" });
    const id = created.json.data.station.id;
    const admin = await adminCall();
    await admin(`/admin/stations/${id}/review`, "PATCH", { decision: "approved" });

    const blocked = await admin(`/admin/stations/${id}/block`, "PATCH", { reason: "  Fake charger photos  " });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.json.data.station.blockReason, "Fake charger photos");
    const owned = (await (await ownerCall())("/stations")).json.data.stations.find((s: { id: string }) => s.id === id);
    assert.equal(owned.blockReason, "Fake charger photos", "the owner sees why");

    const unblocked = await admin(`/admin/stations/${id}/unblock`, "PATCH");
    assert.equal(unblocked.json.data.station.blockReason, undefined, "the reason is gone once unblocked");
  });
});

describe("stations: owner deletes their own station", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");

  it("removes the owner's own station", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Delete Charger" });
    const id = created.json.data.station.id;
    const r = await (await ownerCall())(`/stations/${id}`, "DELETE");
    assert.equal(r.status, 200);
    assert.equal(await Station.findById(id), null);
  });

  it("returns 404 for another owner's station, and for an unknown id", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    const other = await User.findOne({ email: "station-other@example.test" });
    assert.equal((await as(other!.id, "owner")(`/stations/${mine!.id}`, "DELETE")).status, 404);
    assert.equal((await (await ownerCall())(`/stations/${"0".repeat(24)}`, "DELETE")).status, 404);
    assert.ok(await Station.findById(mine!.id), "the other owner's station is still there");
  });

  it("refuses to delete a blocked station until an admin unblocks it", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Blocked Delete Charger" });
    const id = created.json.data.station.id;
    await (
      await adminCall()
    )(`/admin/stations/${id}/review`, "PATCH", { decision: "approved" });
    await (
      await adminCall()
    )(`/admin/stations/${id}/block`, "PATCH", { reason: "Fake listing" });
    assert.equal((await (await ownerCall())(`/stations/${id}`, "DELETE")).status, 409);
    assert.ok(await Station.findById(id), "still there while blocked");
  });

  it("does not let a non-owner delete", async () => {
    const mine = await Station.findOne({ name: "Review Charger One" });
    assert.equal((await as((await User.findOne({ role: "user" }))!.id, "user")(`/stations/${mine!.id}`, "DELETE")).status, 403);
  });
});

describe("stations: a rejected application is closed", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerCall = async () => as((await User.findOne({ email: "station-owner@example.test" }))!.id, "owner");

  it("refuses to edit or resubmit a rejected station, but a fresh application is accepted", async () => {
    const created = await (await ownerCall())("/stations", "POST", { ...station, name: "Closed Charger" });
    const id = created.json.data.station.id;
    await (
      await adminCall()
    )(`/admin/stations/${id}/review`, "PATCH", { decision: "rejected", note: "Not a charging site." });
    const owner = await ownerCall();

    assert.equal((await owner(`/stations/${id}`, "PATCH", { name: "Closed Charger 2" })).status, 409, "no edit");
    assert.equal((await owner(`/stations/${id}/resubmit`, "POST")).status, 409, "no resubmit");
    assert.equal((await Station.findById(id))!.reviewStatus, "rejected", "still rejected");

    const fresh = await owner("/stations", "POST", { ...station, name: "Closed Charger" });
    assert.equal(fresh.status, 201);
    assert.equal(fresh.json.data.station.reviewStatus, "pending", "the new application goes to review");
    assert.notEqual(fresh.json.data.station.id, id, "it is a separate application");
  });
});

describe("stations: admin sees one owner with their stations", () => {
  const adminCall = async () => as((await User.findOne({ role: "admin" }))!.id, "admin");
  const ownerUser = async () => (await User.findOne({ email: "station-owner@example.test" }))!;

  it("returns the owner's details and every station they listed, admins only", async () => {
    const owner = await ownerUser();
    await as(owner.id, "owner")("/stations", "POST", { ...station, name: "Owner Page Charger" });

    const r = await (await adminCall())(`/admin/owners/${owner.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.data.owner.email, "station-owner@example.test");
    assert.equal(r.json.data.owner.ownerStatus, "approved");
    assert.ok(
      r.json.data.stations.some((s: { name: string }) => s.name === "Owner Page Charger"),
      "lists the owner's station",
    );
    assert.ok(
      r.json.data.stations.every((s: { ownerId?: unknown }) => s.ownerId === undefined),
      "no owner id leaks into the station list",
    );

    assert.equal((await as(owner.id, "owner")(`/admin/owners/${owner.id}`)).status, 403);
  });

  it("returns 404 for a malformed id, an unknown id, and a user who is not an owner", async () => {
    const admin = await adminCall();
    assert.equal((await admin("/admin/owners/not-an-id")).status, 404);
    assert.equal((await admin(`/admin/owners/${"0".repeat(24)}`)).status, 404);
    const adminUser = await User.findOne({ role: "admin" });
    assert.equal((await admin(`/admin/owners/${adminUser!.id}`)).status, 404);
  });
});
