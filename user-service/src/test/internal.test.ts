/*
 * Integration tests for what the other services ask of this one (creating and reading accounts), and for what people are
 * told about their accounts.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { routePaths } from "./app";
import { setupIntegration } from "./integration";

const { app, env, notifications, told } = await setupIntegration("evspot_user_internal_test");
const { User } = await import("@/models/user/user.model");
const { getDependencies } = await import("@/config/dependencies");

const key = { "x-evspot-service-key": env.INTERNAL_SERVICE_KEY };
const create = (body: object, headers: Record<string, string> = key) => request(app).post("/internal/users").set(headers).send(body);

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(routePaths).toEqual([
      "/[...path]",
      "/admin/admins/[id]/block",
      "/admin/admins/[id]/remove",
      "/admin/admins/[id]/unblock",
      "/admin/owners",
      "/admin/owners/[id]/approve",
      "/admin/owners/[id]/block",
      "/admin/owners/[id]/reject",
      "/admin/owners/[id]/unblock",
      "/admin/users",
      "/admin/users/[id]",
      "/admin/users/[id]/block",
      "/admin/users/[id]/cars",
      "/admin/users/[id]/make-admin",
      "/admin/users/[id]/unblock",
      "/cars",
      "/cars/[id]",
      "/health",
      "/internal/users",
      "/internal/users/[id]",
      "/internal/users/[id]/cars/[carId]",
      "/internal/users/overview",
      "/ready",
      "/user/profile",
    ]);
  });

  it("answers anything else with JSON 404", async () => {
    expect((await request(app).get("/admin/users/a/b/c")).body.code).toBe("NOT_FOUND");
  });
});

describe("looking up several accounts", () => {
  const lookup = (ids: string, headers: Record<string, string> = key) => request(app).get(`/internal/users?ids=${ids}`).set(headers);

  it("answers with those that exist, and leaves out unknown and malformed ids", async () => {
    const a = (await create({ name: "Look One", email: "look1@example.test", role: "owner", phone: "9876500000" })).body.data.account.id as string;
    const b = (await create({ name: "Look Two", email: "look2@example.test", role: "user" })).body.data.account.id as string;
    const res = await lookup(`${a},${b},${new mongoose.Types.ObjectId().toString()},nonsense`);
    expect(res.status).toBe(200);
    expect(res.body.data.accounts.map((x: { id: string }) => x.id).sort()).toEqual([a, b].sort());
    expect(res.body.data.accounts.find((x: { id: string }) => x.id === a)).toMatchObject({ name: "Look One", email: "look1@example.test", phone: "9876500000", blocked: false });
  });

  it("lists every owner, and nobody else, for ?role=owner", async () => {
    const id = async (email: string, role: string) => (await create({ name: "Role Test", email, role, ...(role === "owner" ? { phone: "9876500001" } : {}) })).body.data.account.id as string;
    const [owner, driver] = [await id("role-owner@example.test", "owner"), await id("role-driver@example.test", "user")];
    const list = (role: string, headers: Record<string, string> = key) => request(app).get(`/internal/users?role=${role}`).set(headers);
    const res = await list("owner");
    const ids = res.body.data.accounts.map((a: { id: string }) => a.id);
    expect(ids).toContain(owner);
    expect(ids).not.toContain(driver);
    expect(res.body.data.accounts.every((a: { role: string }) => a.role === "owner")).toBe(true);
    // No other role can be listed, and not without the key.
    expect((await list("user")).status).toBe(400);
    expect((await list("owner", {})).status).toBe(401);
  });

  it("is for services only, and takes 1 to 100 ids", async () => {
    expect((await lookup("a", {})).status).toBe(401);
    expect((await lookup("")).status).toBe(400);
    expect((await lookup(Array.from({ length: 101 }, () => new mongoose.Types.ObjectId().toString()).join(","))).status).toBe(400);
  });
});

describe("creating an account", () => {
  it("creates it verified, owners pending, and welcomes them", async () => {
    const res = await create({ name: "Asha", email: "Asha@Example.test", role: "owner", phone: "98765 43210" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      created: true,
      account: { name: "Asha", email: "asha@example.test", role: "owner", ownerStatus: "pending", phone: "9876543210", blocked: false, emailVerified: true },
    });
    const id = res.body.data.account.id as string;
    expect(told(id)).toEqual(["Welcome to EV Spot, station owner"]);
    expect(notifications.state.keys.at(-1)).toBe(env.INTERNAL_SERVICE_KEY);
    expect(notifications.state.received.at(-1)!.key).toBe(`a:${id}:welcome`);
    expect((await User.findById(id))?.syncedVersion).toBe(1);
  });

  it("returns the existing account for an email that has one, changes nothing and tells nobody again", async () => {
    const first = await create({ name: "Ravi", email: "ravi@example.test", role: "user" });
    const again = await create({ name: "Someone Else", email: "RAVI@example.test", role: "admin" });
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ created: false, account: { id: first.body.data.account.id, name: "Ravi", role: "user" } });
    expect(told(first.body.data.account.id)).toEqual(["Welcome to EV Spot"]);
  });

  it("checks the input", async () => {
    for (const body of [
      { name: "X", email: "nope", role: "user" },
      { name: "X", email: "x@example.test", role: "root" },
      { name: "", email: "x@example.test", role: "user" },
      { name: "X", email: "x@example.test", role: "user", phone: "12" },
    ]) {
      expect((await create(body)).status).toBe(400);
    }
  });

  it("is for the other services only", async () => {
    for (const headers of [{} as Record<string, string>, { "x-evspot-service-key": "" }, { "x-evspot-service-key": "x".repeat(40) }]) {
      const res = await create({ name: "Mallory", email: "mallory@example.test", role: "admin" }, headers);
      expect([res.status, res.body.code]).toEqual([401, "SERVICE_KEY_INVALID"]);
    }
    expect(await User.exists({ email: "mallory@example.test" })).toBeNull();
  });
});

describe("reading an account", () => {
  it("returns everything but the outbox fields, and 404 for an unknown or malformed id", async () => {
    const id = (await create({ name: "Meera", email: "meera@example.test", role: "user" })).body.data.account.id as string;
    const res = await request(app).get(`/internal/users/${id}`).set(key);
    expect(res.body.data.account).toMatchObject({ id, name: "Meera", role: "user", blocked: false });
    expect(JSON.stringify(res.body)).not.toContain("syncVersion");
    expect((await request(app).get("/internal/users/64b7f0c2a1b2c3d4e5f6a7b8").set(key)).status).toBe(404);
    expect((await request(app).get("/internal/users/nope").set(key)).status).toBe(404);
    expect((await request(app).get(`/internal/users/${id}`)).status).toBe(401);
  });
});

describe("account notices", () => {
  it("are sent later when the notification service did not take them", async () => {
    notifications.state.status = 503;
    const id = (await create({ name: "Offline", email: "offline@example.test", role: "user" })).body.data.account.id as string;
    expect(told(id)).toEqual([]);
    expect((await User.findById(id))?.syncedVersion).toBe(0);

    notifications.state.status = 200;
    expect(await getDependencies().accountNotices.sweep()).toBeGreaterThanOrEqual(1);
    expect(told(id)).toEqual(["Welcome to EV Spot"]);
    expect((await User.findById(id))?.syncedVersion).toBe(1);
    // Nothing is left to send.
    await getDependencies().accountNotices.sweep();
    expect(told(id)).toHaveLength(1);
  });

  it("never moves the record of what was told backwards", async () => {
    const id = (await create({ name: "Order", email: "order@example.test", role: "user" })).body.data.account.id as string;
    await User.updateOne({ _id: id }, { syncedVersion: 5, syncVersion: 5 });
    const { UserRepository } = await import("@/repositories/user/user.repository");
    await new UserRepository().markNoticed(id, 3, { role: "admin", blocked: true });
    const user = await User.findById(id);
    expect([user?.syncedVersion, user?.noticed?.role]).toEqual([5, "user"]);
  });

  it("do not welcome again the accounts the old server had already been told of", async () => {
    const before = await User.create({ name: "Old", email: "old@example.test", role: "owner", ownerStatus: "approved", syncVersion: 4, syncedVersion: 4 });
    const unsent = await User.create({ name: "Never Sent", email: "unsent@example.test", role: "user" });
    const { prepareAccounts } = await import("@/services/migration/prepareAccounts");
    await prepareAccounts();
    await getDependencies().accountNotices.sweep();
    expect(told(before.id)).toEqual([]);
    expect(told(unsent.id)).toEqual(["Welcome to EV Spot"]);
    expect((await User.findById(before.id))?.noticed).toMatchObject({ role: "owner", ownerStatus: "approved", blocked: false });
  });
});

describe("the dashboard's account figures", () => {
  it("counts drivers, owners and new drivers, and lists the newest accounts, for services only", async () => {
    await User.deleteMany({});
    const old = new Date("2020-01-01T00:00:00Z");
    await User.collection.insertOne({ name: "Old Driver", email: "od@example.test", role: "user", createdAt: old, updatedAt: old });
    const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000);
    await User.collection.insertMany([
      { name: "New Driver", email: "nd@example.test", role: "user", createdAt: at(60), updatedAt: at(60) },
      { name: "An Owner", email: "ao@example.test", role: "owner", createdAt: at(30), updatedAt: at(30) },
      { name: "An Admin", email: "aa@example.test", role: "admin", createdAt: at(10), updatedAt: at(10) },
    ]);
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const res = await request(app).get(`/internal/users/overview?since=${since}`).set(key);
    expect(res.body.data).toMatchObject({ drivers: 2, owners: 1, newDrivers: 1 });
    expect(res.body.data.recent.map((u: { name: string }) => u.name)).toEqual(["An Owner", "New Driver", "Old Driver"]);
    expect((await request(app).get(`/internal/users/overview?since=${since}`)).status).toBe(401);
  });
});

describe("health", () => {
  it("is ready while the database answers", async () => {
    expect((await request(app).get("/ready")).body.data.ready).toBe(true);
    await mongoose.disconnect();
    try {
      expect((await request(app).get("/health")).status).toBe(200);
      expect((await request(app).get("/ready")).status).toBe(503);
    } finally {
      await mongoose.connect(env.MONGODB_URI);
    }
  });
});
