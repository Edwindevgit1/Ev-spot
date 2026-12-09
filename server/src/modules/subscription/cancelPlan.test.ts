/*
 * Integration tests for cancelling a plan and choosing another. A commission plan ends at once with no fee. A fixed plan
 * is not refunded: it runs to the end of the paid month, does not renew, and a commission plan waits for that month to end.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { signedIn } = await setupIntegration("evspot_cancel_plan_test");
const { SubscriptionPlan, OwnerSubscription } = await import("./models/subscription.model.js");

const DAY = 24 * 60 * 60 * 1000;

describe("cancelling a plan and choosing another", () => {
  it("offers both plans to choose from", async () => {
    await SubscriptionPlan.create([
      { planType: "fixed", enabled: true, monthlyAmountPaise: 50_000, version: 1 },
      { planType: "commission", enabled: true, commissionPercent: 10, version: 1 },
    ]);
  });

  it("cancelling a commission plan ends it at once, with no fee, and the owner can choose another plan", async () => {
    const { agent, account } = await signedIn({ role: "owner", subscribed: false });
    const selected = await agent.post("/owner/subscription/select").send({ model: "commission" });
    expect(selected.status).toBe(201);
    const accepted = await agent.post("/owner/subscription/commission/accept").send({ subscriptionId: selected.body.data.subscription.id, accept: true });
    expect(accepted.status).toBe(200);

    const cancelled = await agent.post("/owner/subscription/cancel");
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.active).toBeNull();
    expect(cancelled.body.data.access.showOnMap).toBe(false);
    const ended = await OwnerSubscription.findOne({ ownerId: account.id, planType: "commission" });
    expect([ended?.status, ended?.endedReason]).toEqual(["ended", "Cancelled by the owner"]);

    // Nothing is left to cancel now.
    const again = await agent.post("/owner/subscription/cancel");
    expect(again.status).toBe(409);

    // Another plan can be chosen straight away.
    const other = await agent.post("/owner/subscription/select").send({ model: "fixed" });
    expect(other.status).toBe(201);
    expect(other.body.data.subscription.status).toBe("pending");
  });

  it("cancelling a pending selection drops it, so the owner can choose again", async () => {
    const { agent } = await signedIn({ role: "owner", subscribed: false });
    expect((await agent.post("/owner/subscription/select").send({ model: "commission" })).status).toBe(201);

    const cancelled = await agent.post("/owner/subscription/cancel");
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.pending).toBeNull();

    expect((await agent.post("/owner/subscription/select").send({ model: "fixed" })).status).toBe(201);
  });

  it("cancelling a fixed plan keeps it running to the end of the paid month, with no renewal and no refund", async () => {
    // An approved owner signs up with a live fixed plan.
    const { agent } = await signedIn({ role: "owner" });

    const cancelled = await agent.post("/owner/subscription/cancel");
    expect(cancelled.status).toBe(200);
    const current = cancelled.body.data;
    expect(current.active.status).toBe("active");
    expect(current.active.cancelledAt).not.toBeNull();
    expect(current.canRenew).toBe(false);
    expect(current.access.showOnMap).toBe(true);
    expect(current.switching.commission.allowed).toBe(false);

    expect((await agent.post("/owner/subscription/fixed/renew")).status).toBe(409);
    expect((await agent.post("/owner/subscription/cancel")).status).toBe(409);
  });

  it("once the paid month ends, the owner is restricted and can choose another plan", async () => {
    const { agent, account } = await signedIn({ role: "owner" });
    await agent.post("/owner/subscription/cancel").expect(200);
    await OwnerSubscription.updateMany({ ownerId: account.id, status: "active" }, { $set: { expiryDate: new Date(Date.now() - DAY) } });

    const after = (await agent.get("/owner/subscription/current")).body.data;
    expect(after.active).toBeNull();
    expect(after.access.showOnMap).toBe(false);

    const accepted = await agent.post("/owner/subscription/select").send({ model: "commission" });
    expect(accepted.status).toBe(201);
  });
});
