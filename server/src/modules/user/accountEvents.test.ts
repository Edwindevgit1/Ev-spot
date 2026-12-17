/* Integration tests for what the auth service tells this server: a new account gets one welcome notification. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, env, createAccount, signedIn } = await setupIntegration("evspot_account_events_test");
const { Notification } = await import("./models/notification.model.js");
const { WELCOME_MESSAGES } = await import("../../shared/constants/messages.js");

const created = (userId: unknown, key: string = env.internalServiceKey) => request(app).post("/internal/accounts/created").set("x-evspot-service-key", key).send({ userId });

describe("a new account", () => {
  it("is welcomed, drivers and owners each in their own words", async () => {
    const driver = await createAccount();
    const owner = await createAccount({ role: "owner" });
    expect((await created(driver.id)).status).toBe(200);
    expect((await created(owner.id)).status).toBe(200);
    expect((await Notification.find({ userId: driver.id })).map((n) => n.title)).toEqual([WELCOME_MESSAGES.DRIVER_TITLE]);
    expect((await Notification.find({ userId: owner.id })).map((n) => n.title)).toEqual([WELCOME_MESSAGES.OWNER_TITLE]);
  });

  it("is refused without the service key, even from a signed-in admin, and tells nobody", async () => {
    const driver = await createAccount();
    const { agent: admin } = await signedIn({ role: "admin" });
    for (const res of [await created(driver.id, ""), await created(driver.id, "wrong".repeat(10)), await admin.post("/internal/accounts/created").send({ userId: driver.id })]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("SERVICE_KEY_INVALID");
    }
    expect(await Notification.countDocuments({ userId: driver.id })).toBe(0);
  });

  it("must exist", async () => {
    expect((await created("64b7f0c2a1b2c3d4e5f6a7b8")).status).toBe(404);
    expect((await created({ $ne: null })).status).toBe(400);
  });
});

describe("signing in", () => {
  it("is not served here any more", async () => {
    expect((await request(app).post("/auth/login").send({ email: "a@example.test", password: "x" })).status).toBe(404);
  });
});
