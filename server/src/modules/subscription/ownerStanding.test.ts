/*
 * Integration tests for the admin's view of a station owner on the station review page: approval, block, plan and whether
 * the owner can operate now. The owner is in the same database, so their plan and access come from the real records.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_owner_standing_test");
const { SubscriptionPlan } = await import("./models/subscription.model.js");

async function adminAgent() {
  return await signIn(await createAccount({ role: "admin" }));
}

describe("the admin's view of a station owner", () => {
  it("offers both plans", async () => {
    await SubscriptionPlan.create([
      { planType: "fixed", enabled: true, monthlyAmountPaise: 50_000, version: 1 },
      { planType: "commission", enabled: true, commissionPercent: 10, version: 1 },
    ]);
  });

  it("shows a subscribed owner's plan, expiry and that they can operate", async () => {
    const owner = await signedIn({ role: "owner" });
    const adm = await adminAgent();

    const res = await adm.get(`/admin/owners/${owner.account.id}/subscription`);
    expect(res.status).toBe(200);
    const standing = res.body.data.standing;
    expect(standing.ownerId).toBe(owner.account.id);
    expect(standing.subscription.model).toBe("fixed");
    expect(standing.subscription.status).toBe("active");
    expect(standing.subscription.expiryDate).toBeTruthy();
    expect(standing.access.showOnMap).toBe(true);
    expect(standing.access.receiveBookings).toBe(true);
  });

  it("shows an owner with no plan as restricted", async () => {
    const owner = await signedIn({ role: "owner", subscribed: false });
    const adm = await adminAgent();

    const standing = (await adm.get(`/admin/owners/${owner.account.id}/subscription`)).body.data.standing;
    expect(standing.subscription).toBeNull();
    expect(standing.access.showOnMap).toBe(false);
  });

  it("returns not found for a user who is not an owner, and for a malformed id", async () => {
    const driver = await signedIn({ role: "user" });
    const adm = await adminAgent();
    expect((await adm.get(`/admin/owners/${driver.account.id}/subscription`)).status).toBe(404);
    expect((await adm.get("/admin/owners/not-an-id/subscription")).status).toBe(404);
  });
});
