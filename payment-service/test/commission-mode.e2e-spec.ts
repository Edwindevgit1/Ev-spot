/* Commission is marked like the money it came from, and admin reporting never counts pretend or unmarked commission as real. */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration, planData } from "./utils/integration";
import { SubscriptionClient } from "../src/clients/subscription/subscription.client";
import { CommissionService } from "../src/payments/commission.service";
import { paymentRepository } from "./utils/payment-models";
import { paymentsConfig } from "./utils/plan-payments";

const { nest, signedIn } = await setupIntegration("evspot_commission_mode_test");
/** The subscription service, as this one calls it. */
const plans = () => nest.get(SubscriptionClient);
const { OwnerSubscription } = planData();

const oid = () => new mongoose.Types.ObjectId();
const repo = paymentRepository();

async function session(service: CommissionService, grossPaise: number) {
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
    expect((await session(new CommissionService(repo, plans(), paymentsConfig(true)), 10_000)).record!.mode).toBe("simulated");
    expect((await session(new CommissionService(repo, plans(), paymentsConfig(false)), 20_000)).record!.mode).toBeUndefined();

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
