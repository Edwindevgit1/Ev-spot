/*
 * Integration tests for paying a fixed plan from the owner's wallet. The money leaves the owner's wallet and is recorded as
 * the platform's revenue, once per payment. A cancelled plan is not counted as active by the admin.
 */
import { describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration.js";

const { signedIn, createAccount, signIn } = await setupIntegration("evspot_wallet_plan_test");
const { SubscriptionPlan, OwnerSubscription } = await import("./models/subscription.model.js");

const DAY = 24 * 60 * 60 * 1000;
const PLAN_PAISE = 50_000; // ₹500 a month

let admin: Agent | null = null;
/** The admin session, signed in once. */
async function adminAgent(): Promise<Agent> {
  if (!admin) admin = await signIn(await createAccount({ role: "admin" }));
  return admin;
}

/** An owner with a pending fixed selection and the given rupees in their wallet. */
async function ownerWithSelection(rupees: number) {
  const owner = await signedIn({ role: "owner", subscribed: false });
  if (rupees > 0) await owner.agent.post("/owner/wallet/topup").send({ amountRupees: rupees }).expect(200);
  const selected = await owner.agent.post("/owner/subscription/select").send({ model: "fixed" });
  expect(selected.status).toBe(201);
  return { ...owner, subscriptionId: selected.body.data.subscription.id as string };
}

const ownerBalance = async (agent: Agent): Promise<number> => (await agent.get("/owner/wallet")).body.data.balancePaise;

/** The owner who paid in the second test. Later tests cancel and renew their plan. */
let paying: Awaited<ReturnType<typeof ownerWithSelection>>;

describe("paying a fixed plan from the owner's wallet", () => {
  it("offers the fixed plan", async () => {
    await SubscriptionPlan.create([
      { planType: "fixed", enabled: true, monthlyAmountPaise: PLAN_PAISE, version: 1 },
      { planType: "commission", enabled: true, commissionPercent: 10, version: 1 },
    ]);
  });

  it("refuses when the wallet is short, takes nothing, and leaves the plan pending", async () => {
    const { agent, subscriptionId } = await ownerWithSelection(100);
    const r = await agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("INSUFFICIENT_BALANCE");
    expect(await ownerBalance(agent)).toBe(10_000);
    const current = (await agent.get("/owner/subscription/current")).body.data;
    expect(current.active).toBeNull();
    expect(current.pending.id).toBe(subscriptionId);
  });

  it("takes the monthly amount from the wallet, activates the plan, and records the same amount as platform revenue", async () => {
    paying = await ownerWithSelection(600);
    const r = await paying.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: paying.subscriptionId });
    expect(r.status).toBe(201);
    expect(r.body.data.subscription.status).toBe("active");
    expect(r.body.data.payment.status).toBe("paid");
    expect(await ownerBalance(paying.agent)).toBe(60_000 - PLAN_PAISE);

    const history = (await paying.agent.get("/owner/wallet")).body.data.transactions as { type: string; direction: string; amountPaise: number }[];
    expect(history.some((t) => t.type === "subscription" && t.direction === "debit" && t.amountPaise === PLAN_PAISE)).toBe(true);

    const revenue = (await (await adminAgent()).get("/admin/subscriptions/revenue")).body.data;
    // Pretend money: recorded in full as simulated, and none of it as collected.
    expect(revenue.simulated).toEqual({ totalPaise: PLAN_PAISE, count: 1 });
    expect(revenue.balancePaise).toBe(0);
    expect(revenue.entries[0]).toMatchObject({ ownerId: paying.account.id, planType: "fixed", kind: "initial", amountPaise: PLAN_PAISE });
  });

  it("the admin counts a cancelled fixed plan as cancelled, not active, until its month ends", async () => {
    const adm = await adminAgent();
    expect((await adm.get("/admin/subscriptions/summary")).body.data.counts.active).toBe(1);

    await paying.agent.post("/owner/subscription/cancel").expect(200);

    const after = (await adm.get("/admin/subscriptions/summary")).body.data;
    expect(after.counts.active).toBe(0);
    expect(after.counts.cancelled).toBe(1);
    expect(after.byModel.fixed).toBe(0);

    const cancelled = (await adm.get("/admin/subscriptions/owners?status=cancelled")).body.data.owners as { ownerId: string }[];
    expect(cancelled.map((o) => o.ownerId)).toEqual([paying.account.id]);
    expect((await adm.get("/admin/subscriptions/owners?status=active")).body.data.owners).toHaveLength(0);

    // A cancelled plan cannot be renewed from the wallet.
    expect((await paying.agent.post("/owner/subscription/fixed/renew/wallet")).status).toBe(409);
  });

  it("renews from the wallet near the end of the month, extends the plan, and records a second revenue line", async () => {
    const owner = await ownerWithSelection(1000);
    await owner.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId: owner.subscriptionId }).expect(201);
    // Move the paid month into the renewal window.
    await OwnerSubscription.updateMany({ ownerId: owner.account.id, status: "active" }, { $set: { expiryDate: new Date(Date.now() + 2 * DAY), renewalStatus: "due" } });

    const renewed = await owner.agent.post("/owner/subscription/fixed/renew/wallet");
    expect(renewed.status).toBe(201);
    expect(renewed.body.data.subscription.status).toBe("active");
    expect(await ownerBalance(owner.agent)).toBe(100_000 - 2 * PLAN_PAISE);

    const revenue = (await (await adminAgent()).get("/admin/subscriptions/revenue")).body.data;
    expect(revenue.simulated).toEqual({ totalPaise: 3 * PLAN_PAISE, count: 3 });
    expect(revenue.balancePaise).toBe(0);
    expect(revenue.entries.filter((e: { ownerId: string }) => e.ownerId === owner.account.id).map((e: { kind: string }) => e.kind)).toEqual(["renewal", "initial"]);
  });
});
