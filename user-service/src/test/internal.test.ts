/*
 * Integration tests for what the other services ask of this one (creating and reading accounts), and for the outbox that
 * keeps the server's copy of every account up to date.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { routePaths } from "./app";
import { setupIntegration } from "./integration";

const { app, env, server, synced } = await setupIntegration("evspot_user_internal_test");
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
      "/admin/users/[id]/make-admin",
      "/admin/users/[id]/unblock",
      "/health",
      "/internal/users",
      "/internal/users/[id]",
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
  it("creates it verified, owners pending, and sends it to the server", async () => {
    const res = await create({ name: "Asha", email: "Asha@Example.test", role: "owner", phone: "98765 43210" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      created: true,
      account: { name: "Asha", email: "asha@example.test", role: "owner", ownerStatus: "pending", phone: "9876543210", blocked: false, emailVerified: true },
    });
    const id = res.body.data.account.id as string;
    expect(synced(id).map((s) => s.version)).toEqual([1]);
    expect(server.state.keys.at(-1)).toBe(env.INTERNAL_SERVICE_KEY);
    expect((await User.findById(id))?.syncedVersion).toBe(1);
  });

  it("returns the existing account for an email that has one, changes nothing and sends nothing", async () => {
    const first = await create({ name: "Ravi", email: "ravi@example.test", role: "user" });
    const again = await create({ name: "Someone Else", email: "RAVI@example.test", role: "admin" });
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ created: false, account: { id: first.body.data.account.id, name: "Ravi", role: "user" } });
    expect(synced(first.body.data.account.id)).toHaveLength(1);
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

describe("the server's copy", () => {
  it("keeps a change the server did not take, and sends the newest version once it is back", async () => {
    server.state.status = 503;
    const id = (await create({ name: "Offline", email: "offline@example.test", role: "user" })).body.data.account.id as string;
    await User.updateOne({ _id: id }, { $set: { name: "Offline Renamed" }, $inc: { syncVersion: 1 } });
    expect(synced(id)).toHaveLength(0);
    expect((await User.findById(id))?.syncedVersion).toBe(0);

    server.state.status = 200;
    expect(await getDependencies().accountSync.sweep()).toBeGreaterThanOrEqual(1);
    expect(synced(id).map((s) => [s.version, s.account.name])).toEqual([[2, "Offline Renamed"]]);
    expect((await User.findById(id))?.syncedVersion).toBe(2);
    // Nothing is left to send.
    await getDependencies().accountSync.sweep();
    expect(synced(id)).toHaveLength(1);
  });

  it("never moves the record of what was taken backwards", async () => {
    const id = (await create({ name: "Order", email: "order@example.test", role: "user" })).body.data.account.id as string;
    await User.updateOne({ _id: id }, { syncedVersion: 5, syncVersion: 5 });
    const { UserRepository } = await import("@/repositories/user/user.repository");
    await new UserRepository().markSynced(id, 3);
    expect((await User.findById(id))?.syncedVersion).toBe(5);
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
