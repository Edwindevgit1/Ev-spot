/* Commission is marked like the money it came from, and admin reporting never counts pretend or unmarked commission as real. */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { signedIn } = await setupIntegration("evspot_commission_mode_test");
const { CommissionService } = await import("./services/commission.service.js");
const { SubscriptionRepository } = await import("./repositories/subscription.repository.js");
const { OwnerSubscription } = await import("./models/subscription.model.js");

const oid = () => new mongoose.Types.ObjectId();
const repo = new SubscriptionRepository();

async function session(service: InstanceType<typeof CommissionService>, grossPaise: number) {
  const ownerId = oid();
  await OwnerSubscription.create({
    ownerId,
    planType: "commission",
    status: "active",
    pricing: { planVersion: 1, commissionPercent: 10 },
    paymentStatus: "not_required",
    renewalStatus: "not_applicable",
  });
  return await service.split({ _id: oid(), ownerId, stationId: oid(), userId: oid() }, grossPaise);
}

describe("commission by mode", () => {
  it("is totalled apart for admins: only live counts as earned", async () => {
    expect((await session(new CommissionService(repo, true), 10_000)).record!.mode).toBe("simulated");
    expect((await session(new CommissionService(repo, false), 20_000)).record!.mode).toBeUndefined();

    const { agent } = await signedIn({ role: "admin" });
    const summary = (await agent.get("/admin/subscriptions/summary")).body.data;
    expect(summary).toMatchObject({ commissionEarnedPaise: 0, commissionGrossPaise: 0, commissionCount: 0, simulatedCommissionPaise: 1_000, unclassifiedCommissionPaise: 2_000 });
    const rows = (await agent.get("/admin/subscriptions/commissions")).body.data.commissions as { commissionPaise: number; mode: string | null }[];
    expect(rows.map((r) => [r.commissionPaise, r.mode]).sort()).toEqual([
      [1_000, "simulated"],
      [2_000, null],
    ]);
  });
});
