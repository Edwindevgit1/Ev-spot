/*
 * Integration tests for this server's copy of accounts, which the user service keeps up to date, and for the notices an
 * account change sends (welcome, blocked, approved, made an admin, ...).
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, env, signIn } = await setupIntegration("evspot_account_events_test");
const { User } = await import("../auth/models/user/user.model.js");
const { NotificationOutbox: Notification } = await import("./models/notificationOutbox.model.js");
const { ADMIN_MESSAGES, WELCOME_MESSAGES } = await import("../../shared/constants/messages.js");

let n = 0;
const fresh = (over: Record<string, unknown> = {}) => ({
  id: new mongoose.Types.ObjectId().toString(),
  name: "Synced Person",
  email: `synced${++n}@example.test`,
  role: "user",
  blocked: false,
  emailVerified: true,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});
const sync = (account: object, version: number, key: string = env.internalServiceKey) => request(app).post("/internal/accounts/sync").set("x-evspot-service-key", key).send({ account, version });
const titles = async (id: string) => (await Notification.find({ userId: id }).sort({ createdAt: 1 })).map((x) => x.title);

describe("the copy of an account", () => {
  it("is created on the first version, with the account's own creation time, and welcomes the person once", async () => {
    const account = fresh({ phone: "9876543210" });
    const res = await sync(account, 1);
    expect([res.status, res.body.data.outcome]).toEqual([200, "applied"]);
    const copy = await User.findById(account.id);
    expect(copy).toMatchObject({ name: "Synced Person", email: account.email, phone: "9876543210", role: "user", blocked: false, syncVersion: 1 });
    expect(copy?.createdAt.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect((await sync(account, 1)).body.data.outcome).toBe("stale");
    expect(await titles(account.id)).toEqual([WELCOME_MESSAGES.DRIVER_TITLE]);
  });

  it("welcomes an owner as an owner, and an admin not at all", async () => {
    const owner = fresh({ role: "owner", ownerStatus: "pending", phone: "9876543210" });
    const admin = fresh({ role: "admin" });
    await sync(owner, 1);
    await sync(admin, 1);
    expect(await titles(owner.id)).toEqual([WELCOME_MESSAGES.OWNER_TITLE]);
    expect(await titles(admin.id)).toEqual([]);
  });

  it("takes newer versions, ignores older ones that arrive late, and removes a field the account no longer has", async () => {
    const account = fresh({ phone: "9876543210" });
    await sync(account, 1);
    await sync({ ...account, name: "Third", phone: undefined }, 3);
    expect((await sync({ ...account, name: "Second" }, 2)).body.data.outcome).toBe("stale");
    const copy = await User.findById(account.id);
    expect([copy?.name, copy?.phone, copy?.syncVersion]).toEqual(["Third", undefined, 3]);
  });

  it("tells the person when they are blocked or unblocked, approved or rejected, made an admin or not, each once", async () => {
    const owner = fresh({ role: "owner", ownerStatus: "pending", phone: "9876543210" });
    await sync(owner, 1);
    await sync({ ...owner, ownerStatus: "approved" }, 2);
    await sync({ ...owner, ownerStatus: "approved" }, 2);
    await sync({ ...owner, ownerStatus: "approved", blocked: true }, 3);
    await sync({ ...owner, ownerStatus: "approved", blocked: false }, 4);
    await sync({ ...owner, ownerStatus: "rejected" }, 5);
    expect(await titles(owner.id)).toEqual([
      WELCOME_MESSAGES.OWNER_TITLE,
      ADMIN_MESSAGES.OWNER_APPROVED_TITLE,
      ADMIN_MESSAGES.OWNER_BLOCKED_TITLE,
      ADMIN_MESSAGES.OWNER_UNBLOCKED_TITLE,
      ADMIN_MESSAGES.OWNER_REJECTED_TITLE,
    ]);

    const driver = fresh();
    await sync(driver, 1);
    await sync({ ...driver, blocked: true }, 2);
    await sync(driver, 3);
    await sync({ ...driver, role: "admin" }, 4);
    await sync({ ...driver, role: "admin", blocked: true }, 5);
    await sync(driver, 6);
    expect(await titles(driver.id)).toEqual([
      WELCOME_MESSAGES.DRIVER_TITLE,
      ADMIN_MESSAGES.USER_BLOCKED_TITLE,
      ADMIN_MESSAGES.USER_UNBLOCKED_TITLE,
      ADMIN_MESSAGES.ADMIN_GRANTED_TITLE,
      ADMIN_MESSAGES.ADMIN_BLOCKED_TITLE,
      ADMIN_MESSAGES.ADMIN_REMOVED_TITLE,
      ADMIN_MESSAGES.USER_UNBLOCKED_TITLE,
    ]);
  });

  it("is what this server checks on every request: a block in the copy refuses the next request", async () => {
    const account = fresh();
    await sync(account, 1);
    const agent = await signIn({ id: account.id, role: "user" });
    expect((await agent.get("/cars")).status).toBe(200);
    await sync({ ...account, blocked: true }, 2);
    expect((await agent.get("/cars")).body.code).toBe("ACCOUNT_BLOCKED");
  });
});

describe("who may change it", () => {
  it("only the user service, with the service key, even a signed-in admin cannot", async () => {
    const account = fresh();
    const admin = await signIn({ id: fresh().id, role: "admin" });
    for (const res of [await sync(account, 1, ""), await sync(account, 1, "wrong".repeat(10)), await admin.post("/internal/accounts/sync").send({ account, version: 1 })]) {
      expect([res.status, res.body.code]).toEqual([401, "SERVICE_KEY_INVALID"]);
    }
    expect(await User.exists({ _id: account.id })).toBeNull();
  });

  it("checks what it is sent", async () => {
    for (const [account, version] of [
      [fresh({ id: "nope" }), 1],
      [fresh({ role: "root" }), 1],
      [fresh(), 0],
      [fresh({ blocked: "yes" }), 1],
    ] as const) {
      expect((await sync(account, version)).status).toBe(400);
    }
  });
});

describe("signing in, profiles and notifications", () => {
  it("are not served here any more", async () => {
    expect((await request(app).post("/auth/login").send({ email: "a@example.test", password: "x" })).status).toBe(404);
    const account = fresh();
    await sync(account, 1);
    const agent = await signIn({ id: account.id, role: "user" });
    expect((await agent.get("/user/profile")).status).toBe(404);
    expect((await agent.get("/user/notifications")).status).toBe(404);
  });
});
