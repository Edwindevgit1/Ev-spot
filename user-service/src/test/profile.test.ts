/* Integration tests for a person's own profile. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, auth, signedIn, synced } = await setupIntegration("evspot_user_profile_test");
const { User } = await import("@/models/user/user.model");

describe("user profile", () => {
  it("needs a session", async () => {
    expect((await request(app).get("/user/profile")).status).toBe(401);
  });

  it("returns the profile, and whether the account has a password, which the auth service knows", async () => {
    const { account, agent } = await signedIn();
    const res = await agent.get("/user/profile");
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ id: account.id, email: account.email, role: "user", hasPassword: true });

    auth.state.credentials.set(account.id, { hasPassword: false, emailVerified: true });
    expect((await agent.get("/user/profile")).body.data.user.hasPassword).toBe(false);
  });

  it("updates name and phone (spaces and dashes removed), removes the phone with an empty string, and sends each change to the server", async () => {
    const { account, agent } = await signedIn();
    const a = await agent.patch("/user/profile").send({ name: "  New Name ", phone: "+91 98765-43210" });
    expect(a.status).toBe(200);
    expect(a.body.data.user).toMatchObject({ name: "New Name", phone: "+919876543210" });
    const b = await agent.patch("/user/profile").send({ phone: "" });
    expect(b.body.data.user.phone).toBeUndefined();

    expect(synced(account.id).map((s) => [s.version, s.account.name, s.account.phone])).toEqual([
      [2, "New Name", "+919876543210"],
      [3, "New Name", undefined],
    ]);
    expect((await User.findById(account.id))?.syncedVersion).toBe(3);
  });

  it("rejects bad input, unknown fields (role cannot be changed) and empty updates", async () => {
    const { account, agent } = await signedIn();
    expect((await agent.patch("/user/profile").send({ phone: "12" })).body.errors.phone).toBeTruthy();
    expect((await agent.patch("/user/profile").send({ role: "admin" })).status).toBe(400);
    expect((await agent.patch("/user/profile").send({})).status).toBe(400);
    expect((await User.findById(account.id))?.role).toBe("user");
  });

  it("does not let an owner remove their phone", async () => {
    const { account, agent } = await signedIn({ role: "owner", phone: "9876543210" });
    expect((await agent.patch("/user/profile").send({ phone: "" })).status).toBe(400);
    expect((await User.findById(account.id))?.phone).toBe("9876543210");
  });

  it("answers 503, and changes nothing, while the auth service is down", async () => {
    const { account, agent } = await signedIn();
    auth.state.down = true;
    try {
      const res = await agent.patch("/user/profile").send({ name: "Not Saved" });
      expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    } finally {
      auth.state.down = false;
    }
    expect((await User.findById(account.id))?.name).not.toBe("Not Saved");
  });

  it("is refused to a blocked account", async () => {
    const { agent } = await signedIn({ blocked: true });
    const res = await agent.get("/user/profile");
    expect([res.status, res.body.code]).toEqual([403, "ACCOUNT_BLOCKED"]);
  });
});
