import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_user_test";
// The profile is the user service's (user-service/src/test/profile.test.ts). Notifications stay here.

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("../auth/models/user/user.model.js");
const { accessTokenFor } = await import("../../test/tokens.js");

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
  const u = await User.create({ name: "Test Person", email, role, phone, emailVerified: true });
  const id = u._id.toString();
  const token = accessTokenFor(id, role);
  return Object.assign(
    (path: string, method = "GET", body?: unknown) =>
      fetch(base + path, { method, headers: { "content-type": "application/json", cookie: `ev_${id}_access=${token}`, "x-session-role": id }, body: body ? JSON.stringify(body) : undefined }).then(
        async (r) => ({ status: r.status, json: (await r.json()) as any }),
      ),
    { email },
  );
}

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
