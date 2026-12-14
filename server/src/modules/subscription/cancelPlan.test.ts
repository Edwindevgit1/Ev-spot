/*
 * Integration tests for cancelling a plan and choosing another. Cancelling ends the plan at once, for either model. A commission
 * plan carries no fee; a fixed plan is not refunded, so the rest of its paid month is lost.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { signedIn } = await setupIntegration("evspot_cancel_plan_test");
const { SubscriptionPlan, OwnerSubscription } = await import("./models/subscription.model.js");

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

  it("cancelling a fixed plan ends it at once, with no renewal and no refund, and the owner loses access straight away", async () => {
    // An approved owner signs up with a live fixed plan.
    const { agent, account } = await signedIn({ role: "owner" });

    const cancelled = await agent.post("/owner/subscription/cancel");
    expect(cancelled.status).toBe(200);
    const current = cancelled.body.data;
    expect(current.active).toBeNull();
    expect(current.access.showOnMap).toBe(false);
    expect(current.access.receiveBookings).toBe(false);
    const ended = await OwnerSubscription.findOne({ ownerId: account.id, planType: "fixed" });
    expect([ended?.status, ended?.endedReason]).toEqual(["ended", "Cancelled by the owner"]);

    expect((await agent.post("/owner/subscription/cancel")).status).toBe(409);
  });

  it("a plan cancelled before this change, still running to its month end, can be ended now", async () => {
    const { agent, account } = await signedIn({ role: "owner" });
    await OwnerSubscription.updateMany({ ownerId: account.id, status: "active" }, { $set: { cancelledAt: new Date() } });

    const ended = await agent.post("/owner/subscription/cancel");
    expect(ended.status).toBe(200);
    expect(ended.body.data.active).toBeNull();
    expect(ended.body.data.access.showOnMap).toBe(false);
  });

  it("after cancelling a fixed plan, the owner can choose either plan straight away", async () => {
    const { agent } = await signedIn({ role: "owner" });
    await agent.post("/owner/subscription/cancel").expect(200);

    const current = (await agent.get("/owner/subscription/current")).body.data;
    expect(current.switching.fixed.allowed).toBe(true);
    expect(current.switching.commission.allowed).toBe(true);
    expect((await agent.post("/owner/subscription/select").send({ model: "commission" })).status).toBe(201);
  });

  it("a running paid month cannot be switched to the commission plan until it is cancelled", async () => {
    const { agent } = await signedIn({ role: "owner" });

    const current = (await agent.get("/owner/subscription/current")).body.data;
    expect(current.active.model).toBe("fixed");
    expect(current.switching.commission.allowed).toBe(false);
    expect((await agent.post("/owner/subscription/select").send({ model: "commission" })).body.code).toBe("SWITCH_BLOCKED");
  });
});
