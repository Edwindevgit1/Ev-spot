/*
 * Integration tests for admins managing accounts: station owners (approve, reject, block), drivers (block), and the
 * super-admin routes that grant, remove and block admin rights. The person is told of each change before the
 * admin is answered, and blocking or demoting must end the account's sessions in the auth service.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, auth, createAccount, signIn, signedIn, told } = await setupIntegration("evspot_user_admin_test");
const { User } = await import("@/models/user/user.model");

describe("access", () => {
  it.each(["/admin/users", "/admin/owners"])("%s is refused to visitors (401), drivers and owners (403)", async (path) => {
    expect((await request(app).get(path)).status).toBe(401);
    expect((await (await signedIn()).agent.get(path)).status).toBe(403);
    expect((await (await signedIn({ role: "owner" })).agent.get(path)).status).toBe(403);
  });

  it("takes the role from the account, not the token: a demoted admin is refused at once", async () => {
    const admin = await createAccount({ role: "admin" });
    const agent = signIn(admin);
    expect((await agent.get("/admin/users")).status).toBe(200);
    await User.updateOne({ _id: admin.id }, { role: "user" });
    expect((await agent.get("/admin/users")).status).toBe(403);
  });
});

describe("station owners", () => {
  it("lists only owners, pending first", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const approved = await createAccount({ role: "owner" });
    const pending = await createAccount({ role: "owner", ownerStatus: "pending" });
    const ids = (await agent.get("/admin/owners")).body.data.owners.map((o: { id: string }) => o.id);
    expect(ids.indexOf(pending.id)).toBeLessThan(ids.indexOf(approved.id));
    expect(ids).not.toContain((await createAccount()).id);
  });

  it("approves and rejects an owner, and tells them each time", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const owner = await createAccount({ role: "owner", ownerStatus: "pending" });
    const approved = await agent.patch(`/admin/owners/${owner.id}/approve`);
    expect([approved.status, approved.body.data.owner.ownerStatus]).toEqual([200, "approved"]);
    expect((await agent.patch(`/admin/owners/${owner.id}/reject`)).body.data.owner.ownerStatus).toBe("rejected");
    expect(told(owner.id)).toEqual(["Your owner account is approved", "Your owner account was not approved"]);
  });

  it("answers 404 for a driver or an unknown or malformed id, and changes nothing", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    for (const id of [driver.id, "64b7f0c2a1b2c3d4e5f6a7b8", "nope"]) expect((await agent.patch(`/admin/owners/${id}/approve`)).status).toBe(404);
    expect((await User.findById(driver.id))?.ownerStatus).toBeUndefined();
  });

  it("blocks an owner: their sessions end, and they are refused until unblocked", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const owner = await createAccount({ role: "owner" });
    const ownerAgent = signIn(owner);
    expect((await ownerAgent.get("/user/profile")).status).toBe(200);

    expect((await agent.patch(`/admin/owners/${owner.id}/block`)).body.data.owner.blocked).toBe(true);
    expect(auth.state.revoked).toContain(owner.id);
    expect((await ownerAgent.get("/user/profile")).body.code).toBe("ACCOUNT_BLOCKED");

    expect((await agent.patch(`/admin/owners/${owner.id}/unblock`)).body.data.owner.blocked).toBe(false);
    expect((await ownerAgent.get("/user/profile")).status).toBe(200);
  });
});

describe("drivers", () => {
  it("lists every account without password data, and shows one", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    const list = await agent.get("/admin/users");
    expect(list.body.data.users.find((u: { id: string }) => u.id === driver.id)).toMatchObject({ role: "user", blocked: false, emailVerified: true });
    expect(JSON.stringify(list.body)).not.toMatch(/password|syncVersion/i);
    expect((await agent.get(`/admin/users/${driver.id}`)).body.data.user).toMatchObject({ id: driver.id, email: driver.email });
    expect((await agent.get("/admin/users/64b7f0c2a1b2c3d4e5f6a7b8")).status).toBe(404);
    expect((await agent.get("/admin/users/not-an-id")).status).toBe(404);
  });

  it("blocks a driver once: sessions end once, they are told once, and unblocking lets them back in", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    await agent.patch(`/admin/users/${driver.id}/block`).expect(200);
    await agent.patch(`/admin/users/${driver.id}/block`).expect(200);
    expect(auth.state.revoked.filter((id) => id === driver.id)).toHaveLength(1);
    expect(told(driver.id)).toEqual(["Your account has been blocked"]);
    expect((await signIn(driver).get("/user/profile")).status).toBe(403);

    await agent.patch(`/admin/users/${driver.id}/unblock`).expect(200);
    expect(told(driver.id)).toEqual(["Your account has been blocked", "Your account is active again"]);
    expect((await signIn(driver).get("/user/profile")).status).toBe(200);
  });

  it("does not let an admin block themselves or another admin through the user routes", async () => {
    const { account: me, agent } = await signedIn({ role: "admin" });
    const other = await createAccount({ role: "admin" });
    expect((await agent.patch(`/admin/users/${me.id}/block`)).status).toBe(403);
    expect((await agent.patch(`/admin/users/${other.id}/block`)).status).toBe(403);
    expect((await User.findById(other.id))?.blocked).toBeFalsy();
  });
});

describe("admins (super admin only)", () => {
  it("refuses a regular admin, and changes nothing", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    expect((await agent.patch(`/admin/users/${driver.id}/make-admin`)).status).toBe(403);
    expect((await User.findById(driver.id))?.role).toBe("user");
  });

  it("turns a driver with a password into an admin, and only a driver", async () => {
    const { agent } = await signedIn({ role: "admin", superAdmin: true });
    const driver = await createAccount();
    const res = await agent.patch(`/admin/users/${driver.id}/make-admin`);
    expect([res.status, res.body.data.user.role]).toEqual([200, "admin"]);
    expect(told(driver.id)).toEqual(["You are now an admin"]);
    expect((await signIn({ ...driver, role: "admin" }).get("/admin/users")).status).toBe(200);
    expect((await agent.patch(`/admin/users/${(await createAccount({ role: "owner" })).id}/make-admin`)).status).toBe(400);
  });

  it("does not make an admin of an account without a password (it could not use the admin sign-in)", async () => {
    const { agent } = await signedIn({ role: "admin", superAdmin: true });
    const google = await createAccount({ hasPassword: false });
    expect((await agent.patch(`/admin/users/${google.id}/make-admin`)).status).toBe(400);
    expect((await User.findById(google.id))?.role).toBe("user");
  });

  it("removes admin rights: the admin's sessions end and admin access stops at once", async () => {
    const { agent: superAdmin } = await signedIn({ role: "admin", superAdmin: true });
    const { account: admin, agent: adminSession } = await signedIn({ role: "admin" });
    await superAdmin.patch(`/admin/admins/${admin.id}/remove`).expect(200);
    expect((await User.findById(admin.id))?.role).toBe("user");
    expect(auth.state.revoked).toContain(admin.id);
    expect(told(admin.id)).toEqual(["Your admin access was removed"]);
    expect((await adminSession.get("/admin/users")).status).toBe(403);
  });

  it("blocks and unblocks an admin", async () => {
    const { agent: superAdmin } = await signedIn({ role: "admin", superAdmin: true });
    const { account: admin, agent: adminSession } = await signedIn({ role: "admin" });
    await superAdmin.patch(`/admin/admins/${admin.id}/block`).expect(200);
    expect((await adminSession.get("/admin/users")).body.code).toBe("ACCOUNT_BLOCKED");
    await superAdmin.patch(`/admin/admins/${admin.id}/unblock`).expect(200);
    expect((await adminSession.get("/admin/users")).status).toBe(200);
  });

  it("protects super admins and the acting admin, and refuses a driver as an admin", async () => {
    const { account: me, agent } = await signedIn({ role: "admin", superAdmin: true });
    const otherSuper = await createAccount({ role: "admin", superAdmin: true });
    expect((await agent.patch(`/admin/admins/${me.id}/block`)).status).toBe(403);
    expect((await agent.patch(`/admin/admins/${otherSuper.id}/remove`)).status).toBe(403);
    expect((await agent.patch(`/admin/admins/${(await createAccount()).id}/block`)).status).toBe(400);
    expect((await User.findById(otherSuper.id))?.role).toBe("admin");
  });
});
