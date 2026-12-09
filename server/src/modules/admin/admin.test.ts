import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_admin_test";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("../auth/models/user/user.model.js");
const { Notification } = await import("../user/models/notification.model.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("../auth/services/auth/token.service.js");
const { BcryptPasswordHasher } = await import("../auth/services/auth/bcryptPasswordHasher.js");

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
  (path: string, method = "GET") =>
    fetch(base + path, {
      method,
      headers: { cookie: `ev_${role === "admin" ? "admin" : id}_access=${tokens.generateAccessToken({ userId: id, role })}`, "x-session-role": role === "admin" ? "admin" : id },
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

describe("admin: station owners", () => {
  it("is for admins only", async () => {
    assert.equal((await fetch(base + "/admin/owners")).status, 401);
    const driver = await User.create({ name: "Dee", email: "dee@example.test", passwordHash: "x", role: "user", emailVerified: true });
    assert.equal((await as(driver.id, "user")("/admin/owners")).status, 403);
  });

  it("lists only owners, pending first, and approving one notifies them once", async () => {
    const admin = await User.create({ name: "Ada", email: "ada@example.test", passwordHash: "x", role: "admin", emailVerified: true });
    const approved = await User.create({ name: "Old Owner", email: "old@example.test", passwordHash: "x", role: "owner", ownerStatus: "approved", phone: "9876543210", emailVerified: true });
    const pending = await User.create({ name: "New Owner", email: "new@example.test", passwordHash: "x", role: "owner", ownerStatus: "pending", phone: "9876543211", emailVerified: true });
    const call = as(admin.id, "admin");

    const list = await call("/admin/owners");
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.json.data.owners.map((o: { email: string }) => o.email),
      ["new@example.test", "old@example.test"],
    );
    assert.equal(JSON.stringify(list.json).includes("passwordHash"), false);

    const r = await call(`/admin/owners/${pending.id}/approve`, "PATCH");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.owner.ownerStatus, "approved");
    await call(`/admin/owners/${pending.id}/approve`, "PATCH");
    assert.equal(await Notification.countDocuments({ userId: pending._id }), 1, "notified once");
    assert.equal(await Notification.countDocuments({ userId: approved._id }), 0);
  });

  it("answers 404 for a non-owner or unknown id", async () => {
    const admin = await User.findOne({ role: "admin" });
    const driver = await User.findOne({ role: "user" });
    const call = as(admin!.id, "admin");
    assert.equal((await call(`/admin/owners/${driver!.id}/approve`, "PATCH")).status, 404);
    assert.equal((await call("/admin/owners/nope/approve", "PATCH")).status, 404);
    assert.equal((await User.findById(driver!.id))?.ownerStatus, undefined);
  });

  it("rejects a pending owner, notifies them once, and can still approve later", async () => {
    const admin = await User.findOne({ role: "admin" });
    const pending = await User.create({ name: "Rejected Owner", email: "rejected@example.test", passwordHash: "x", role: "owner", ownerStatus: "pending", phone: "9876543212", emailVerified: true });
    const call = as(admin!.id, "admin");

    const r = await call(`/admin/owners/${pending.id}/reject`, "PATCH");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.owner.ownerStatus, "rejected");
    await call(`/admin/owners/${pending.id}/reject`, "PATCH");
    assert.equal(await Notification.countDocuments({ userId: pending._id }), 1, "notified once");

    assert.equal((await call(`/admin/owners/${pending.id}/approve`, "PATCH")).json.data.owner.ownerStatus, "approved");
    assert.equal((await call("/admin/owners/nope/reject", "PATCH")).status, 404);
  });

  it("blocks an owner: they cannot log in until an admin unblocks them", async () => {
    const admin = await User.findOne({ role: "admin" });
    const password = "a blockable owner passphrase 1";
    const owner = await User.create({
      name: "Blockable Owner",
      email: "blockable@example.test",
      passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(password),
      role: "owner",
      ownerStatus: "approved",
      phone: "9876543213",
      emailVerified: true,
    });
    const call = as(admin!.id, "admin");
    const login = () => fetch(base + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: owner.email, password }) });

    assert.equal((await login()).status, 200);
    assert.equal((await as(owner.id, "owner")("/user/profile")).status, 200, "signed in before the block");
    const blocked = await call(`/admin/owners/${owner.id}/block`, "PATCH");
    assert.equal(blocked.status, 200);
    assert.equal(blocked.json.data.owner.blocked, true);
    const refused = await login();
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, "ACCOUNT_BLOCKED");
    // A session they already had is refused on its next request, not when its access token runs out.
    const ownerCall = as(owner.id, "owner");
    assert.equal((await ownerCall("/user/profile")).json.code, "ACCOUNT_BLOCKED");

    const unblocked = await call(`/admin/owners/${owner.id}/unblock`, "PATCH");
    assert.equal(unblocked.json.data.owner.blocked, false);
    assert.equal((await login()).status, 200);
  });
});
