/*
 * Integration tests for admin user management: listing accounts, blocking and unblocking drivers, and the super-admin
 * only routes that grant or remove admin rights. The real app over HTTP (Supertest) against a throwaway MongoDB.
 * Station owner approval is covered in admin.test.ts, station review in station.test.ts.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, createAccount, signIn, signedIn } = await setupIntegration("evspot_admin_users_test");
const { User } = await import("../auth/models/user/user.model.js");
const { Notification } = await import("../user/models/notification.model.js");

describe("admin users: access", () => {
  it("is refused to visitors (401), drivers and owners (403)", async () => {
    expect((await request(app).get("/admin/users")).status).toBe(401);
    const { agent: driver } = await signedIn();
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await driver.get("/admin/users")).status).toBe(403);
    expect((await owner.get("/admin/users")).status).toBe(403);
  });

  it("does not accept an admin session without the admin login (driver login refuses admins)", async () => {
    const admin = await createAccount({ role: "admin" });
    const res = await request(app).post("/auth/login").send({ email: admin.email, password: admin.password });
    expect(res.status).toBe(401);
  });
});

describe("admin users: list and detail", () => {
  it("lists every account without password data", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount({ name: "Listed Driver" });

    const res = await agent.get("/admin/users");

    expect(res.status).toBe(200);
    const found = (res.body.data.users as { id: string; role: string; blocked: boolean }[]).find((u) => u.id === driver.id);
    expect(found).toMatchObject({ role: "user", blocked: false });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it("shows one account, and 404 for an unknown or malformed id", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount({ name: "Detail Driver" });
    expect((await agent.get(`/admin/users/${driver.id}`)).body.data.user).toMatchObject({ id: driver.id, name: "Detail Driver" });
    expect((await agent.get("/admin/users/64b7f0c2a1b2c3d4e5f6a7b8")).status).toBe(404);
    expect((await agent.get("/admin/users/not-an-id")).status).toBe(404);
  });
});

describe("admin users: block and unblock", () => {
  it("blocks a driver: their open session stops working at once, they cannot log in, and they are told once", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const { account: driver, agent: driverSession } = await signedIn();
    expect((await driverSession.get("/auth/me")).status).toBe(200);

    const res = await admin.patch(`/admin/users/${driver.id}/block`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.blocked).toBe(true);
    expect((await User.findById(driver.id))?.blocked).toBe(true);

    const me = await driverSession.get("/auth/me");
    expect(me.status).toBe(403);
    expect(me.body.code).toBe("ACCOUNT_BLOCKED");
    expect((await request(app).post("/auth/login").send({ email: driver.email, password: driver.password })).status).not.toBe(200);

    // Blocking again changes nothing and does not notify again.
    await admin.patch(`/admin/users/${driver.id}/block`).expect(200);
    expect(await Notification.countDocuments({ userId: driver.id })).toBe(1);
  });

  it("unblocks a driver, who can then log in again", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    await admin.patch(`/admin/users/${driver.id}/block`).expect(200);

    const res = await admin.patch(`/admin/users/${driver.id}/unblock`);

    expect(res.status).toBe(200);
    expect(res.body.data.user.blocked).toBe(false);
    expect((await request(app).post("/auth/login").send({ email: driver.email, password: driver.password })).status).toBe(200);
  });

  it("does not let an admin block themselves or another admin through the user routes", async () => {
    const { account: me, agent } = await signedIn({ role: "admin" });
    const other = await createAccount({ role: "admin" });
    expect((await agent.patch(`/admin/users/${me.id}/block`)).status).toBe(403);
    expect((await agent.patch(`/admin/users/${other.id}/block`)).status).toBe(403);
    expect((await User.findById(other.id))?.blocked).toBeFalsy();
  });
});

describe("admin users: super admin only", () => {
  it("refuses a regular admin, and changes nothing", async () => {
    const { agent } = await signedIn({ role: "admin" });
    const driver = await createAccount();
    expect((await agent.patch(`/admin/users/${driver.id}/make-admin`)).status).toBe(403);
    expect((await User.findById(driver.id))?.role).toBe("user");
  });

  it("lets a super admin turn a driver into an admin, who can then use the admin login", async () => {
    const { agent } = await signedIn({ role: "admin", superAdmin: true });
    const driver = await createAccount();

    const res = await agent.patch(`/admin/users/${driver.id}/make-admin`);

    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe("admin");
    const promoted = await signIn({ ...driver, role: "admin" });
    expect((await promoted.get("/auth/admin/me")).status).toBe(200);
  });

  it("only promotes drivers, not station owners", async () => {
    const { agent } = await signedIn({ role: "admin", superAdmin: true });
    const owner = await createAccount({ role: "owner" });
    expect((await agent.patch(`/admin/users/${owner.id}/make-admin`)).status).toBe(400);
  });

  it("removes admin rights, and the removed admin loses admin access immediately", async () => {
    const { agent: superAdmin } = await signedIn({ role: "admin", superAdmin: true });
    const { account: admin, agent: adminSession } = await signedIn({ role: "admin" });
    expect((await adminSession.get("/admin/users")).status).toBe(200);

    await superAdmin.patch(`/admin/admins/${admin.id}/remove`).expect(200);

    expect((await User.findById(admin.id))?.role).toBe("user");
    expect((await adminSession.get("/admin/users")).status).toBe(403);
  });
});

describe("admin users: blocking admins (super admin only)", () => {
  it("lets a super admin block an admin, whose open session stops at once, and unblock them again", async () => {
    const { agent: superAdmin } = await signedIn({ role: "admin", superAdmin: true });
    const { account: admin, agent: adminSession } = await signedIn({ role: "admin" });

    await superAdmin.patch(`/admin/admins/${admin.id}/block`).expect(200);
    expect((await adminSession.get("/admin/users")).status).toBe(403);
    expect((await adminSession.get("/admin/users")).body.code).toBe("ACCOUNT_BLOCKED");

    await superAdmin.patch(`/admin/admins/${admin.id}/unblock`).expect(200);
    expect((await (await signIn(admin)).get("/admin/users")).status).toBe(200);
  });

  it("protects super admins and the acting admin, and refuses a regular admin", async () => {
    const { account: me, agent: superAdmin } = await signedIn({ role: "admin", superAdmin: true });
    const otherSuper = await createAccount({ role: "admin", superAdmin: true });
    const driver = await createAccount();
    const { agent: regular } = await signedIn({ role: "admin" });
    const target = await createAccount({ role: "admin" });

    expect((await superAdmin.patch(`/admin/admins/${me.id}/block`)).status).toBe(403);
    expect((await superAdmin.patch(`/admin/admins/${otherSuper.id}/block`)).status).toBe(403);
    expect((await superAdmin.patch(`/admin/admins/${driver.id}/block`)).status).toBe(400);
    expect((await regular.patch(`/admin/admins/${target.id}/block`)).status).toBe(403);
    expect((await User.findById(target.id))?.blocked).toBeFalsy();
  });
});

describe("admin users: one driver's activity", () => {
  it("shows the driver's cars, bookings and wallet, and 404 for an unknown account", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const { account: driver, agent: driverSession } = await signedIn();
    await driverSession.post("/cars").send({ nickname: "Tiago EV", registrationNumber: "KL-09-AA-0001", batteryKwh: 24, connectorType: "CCS2" }).expect(201);
    await driverSession.post("/wallet/topup").send({ amountRupees: 500 }).expect(200);

    const cars = await admin.get(`/admin/users/${driver.id}/cars`).expect(200);
    expect(cars.body.data.cars.map((c: { nickname: string }) => c.nickname)).toEqual(["Tiago EV"]);

    const bookings = await admin.get(`/admin/users/${driver.id}/bookings`).expect(200);
    expect(bookings.body.data.bookings).toEqual([]);

    const money = await admin.get(`/admin/users/${driver.id}/transactions`).expect(200);
    expect(money.body.data.balancePaise).toBe(50_000);
    expect(money.body.data.totals.topUpsPaise).toBe(50_000);
    expect(money.body.data.transactions).toHaveLength(1);

    for (const part of ["cars", "bookings", "transactions"]) {
      expect((await admin.get(`/admin/users/64b7f0c2a1b2c3d4e5f6a7b8/${part}`)).status).toBe(404);
    }
  });

  it("is admins only", async () => {
    const { account: driver, agent: driverSession } = await signedIn();
    expect((await driverSession.get(`/admin/users/${driver.id}/transactions`)).status).toBe(403);
  });
});
