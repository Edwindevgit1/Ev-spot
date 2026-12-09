import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_user_test";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("../auth/models/user/user.model.js");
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

let n = 0;
async function signedIn(role: "user" | "owner", phone?: string) {
  const email = `${role}${++n}@example.test`;
  const u = await User.create({ name: "Test Person", email, passwordHash: "x", role, phone, emailVerified: true });
  const id = u._id.toString();
  const token = new TokenService(jwtConfig).generateAccessToken({ userId: id, role });
  return Object.assign(
    (path: string, method = "GET", body?: unknown) =>
      fetch(base + path, { method, headers: { "content-type": "application/json", cookie: `ev_${id}_access=${token}`, "x-session-role": id }, body: body ? JSON.stringify(body) : undefined }).then(
        async (r) => ({ status: r.status, json: (await r.json()) as any }),
      ),
    { email },
  );
}

describe("user profile", () => {
  it("needs a session", async () => {
    const r = await fetch(base + "/user/profile");
    assert.equal(r.status, 401);
  });

  it("returns the profile without any password data", async () => {
    const call = await signedIn("user");
    const r = await call("/user/profile");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.user.email, call.email);
    assert.equal(JSON.stringify(r.json).includes("passwordHash"), false);
  });

  it("updates name and phone (spaces and dashes removed), and removes the phone with an empty string", async () => {
    const call = await signedIn("user");
    const a = await call("/user/profile", "PATCH", { name: "  New Name ", phone: "+91 98765-43210" });
    assert.equal(a.status, 200);
    assert.equal(a.json.data.user.name, "New Name");
    assert.equal(a.json.data.user.phone, "+919876543210");
    const b = await call("/user/profile", "PATCH", { phone: "" });
    assert.equal(b.json.data.user.phone, undefined);
  });

  it("rejects bad input, unknown fields (role cannot be changed) and empty updates", async () => {
    const call = await signedIn("user");
    assert.equal((await call("/user/profile", "PATCH", { phone: "12" })).json.errors.phone.length > 0, true);
    assert.equal((await call("/user/profile", "PATCH", { role: "admin" })).status, 400);
    assert.equal((await call("/user/profile", "PATCH", {})).status, 400);
    assert.equal((await User.findOne({ email: call.email }))?.role, "user");
  });

  it("does not let an owner remove their phone", async () => {
    const call = await signedIn("owner", "9876543210");
    const r = await call("/user/profile", "PATCH", { phone: "" });
    assert.equal(r.status, 400);
    assert.equal((await User.findOne({ email: call.email }))?.phone, "9876543210");
  });
});

describe("notifications", () => {
  it("needs a session", async () => {
    assert.equal((await fetch(base + "/user/notifications")).status, 401);
  });

  it("lists newest first with an unread count, and marks one or all as read", async () => {
    const call = await signedIn("user");
    const { Notification } = await import("./models/notification.model.js");
    const u = await User.findOne({ email: call.email });
    await Notification.create({ userId: u!._id, title: "First", body: "a", createdAt: new Date(Date.now() - 5000) });
    await Notification.create({ userId: u!._id, title: "Second", body: "b" });

    const list = await call("/user/notifications");
    assert.deepEqual(
      list.json.data.notifications.map((n: { title: string }) => n.title),
      ["Second", "First"],
    );
    assert.equal(list.json.data.unreadCount, 2);

    const id = list.json.data.notifications[0].id;
    assert.equal((await call(`/user/notifications/${id}/read`, "PATCH")).status, 200);
    assert.equal((await call("/user/notifications")).json.data.unreadCount, 1);

    assert.equal((await call("/user/notifications/read-all", "PATCH")).status, 200);
    assert.equal((await call("/user/notifications")).json.data.unreadCount, 0);
  });

  it("cannot read or touch another user's notification", async () => {
    const owner = await signedIn("user");
    const other = await signedIn("user");
    const { Notification } = await import("./models/notification.model.js");
    const n = await Notification.create({ userId: (await User.findOne({ email: owner.email }))!._id, title: "Mine", body: "x" });
    assert.equal((await other(`/user/notifications/${n._id}/read`, "PATCH")).status, 404);
    assert.equal((await other("/user/notifications")).json.data.notifications.length, 0);
    assert.equal((await other("/user/notifications/not-an-id/read", "PATCH")).status, 404);
    assert.equal((await Notification.findById(n._id))?.readAt, undefined);
  });
});
