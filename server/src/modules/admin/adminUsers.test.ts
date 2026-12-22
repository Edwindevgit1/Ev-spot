/*
 * Integration tests for the admin pages about one account that stay in this server: the driver's cars, bookings and
 * wallet. Listing, blocking and approving accounts are the user service's (user-service/src/test/admin.test.ts).
 */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { signedIn } = await setupIntegration("evspot_admin_users_test", { wallet: true });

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
