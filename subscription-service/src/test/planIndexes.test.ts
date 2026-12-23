/* The service does not start unless the indexes that keep one live plan per owner are really there. */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

await setupIntegration("evspot_plan_indexes_test");
const { ensurePlanIndexes } = await import("../config/indexes");
const { OwnerSubscription, SubscriptionPlan } = await import("../models/subscription.model");

const unique = async (m: { collection: { indexes(): Promise<{ unique?: boolean; name?: string }[]> } }) => (await m.collection.indexes()).filter((i) => i.unique).map((i) => i.name);

describe("plan indexes", () => {
  it("are built when missing, and the check can be repeated", async () => {
    await OwnerSubscription.collection.drop().catch(() => undefined);
    await ensurePlanIndexes();
    await ensurePlanIndexes();
    expect((await unique(OwnerSubscription)).sort()).toEqual(["one_active_per_owner", "one_pending_per_owner"]);
    expect(await unique(SubscriptionPlan)).toEqual(["planType_1"]);
  });

  it("fail when the data already holds duplicates", async () => {
    await SubscriptionPlan.collection.drop();
    await SubscriptionPlan.collection.insertMany([{ planType: "fixed" }, { planType: "fixed" }]);
    await expect(ensurePlanIndexes()).rejects.toThrow(/duplicate key/);
    await SubscriptionPlan.collection.deleteMany({});
    await ensurePlanIndexes();
  });
});
