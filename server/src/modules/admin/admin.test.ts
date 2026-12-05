import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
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

let base = "";
let server: import("node:http").Server;
before(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const tokens = new TokenService(jwtConfig);
const as = (id: string, role: "user" | "owner" | "admin") => (path: string, method = "GET") =>
  fetch(base + path, { method, headers: { cookie: `ev_${role}_access=${tokens.generateAccessToken({ userId: id, role })}` } }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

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
    assert.deepEqual(list.json.data.owners.map((o: { email: string }) => o.email), ["new@example.test", "old@example.test"]);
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
});
