/* The server does not start taking money unless the indexes that stop double counting are really there. */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

await setupIntegration("evspot_money_indexes_test");
const { ensureMoneyIndexes } = await import("./moneyIndexes.js");
const { RevenueEntry, GatewayPaymentClaim, OwnerSubscription } = await import("../../modules/subscription/models/subscription.model.js");

describe("money indexes", () => {
  it("are built when missing, and the check can be repeated", async () => {
    await GatewayPaymentClaim.collection.drop().catch(() => undefined);
    await ensureMoneyIndexes();
    await ensureMoneyIndexes();
    const unique = async (m: { collection: { indexes(): Promise<{ unique?: boolean; name?: string }[]> } }) => (await m.collection.indexes()).filter((i) => i.unique).map((i) => i.name);
    expect(await unique(GatewayPaymentClaim)).toEqual(["providerPaymentId_1"]);
    expect(await unique(RevenueEntry)).toEqual(["paymentId_1"]);
    expect((await unique(OwnerSubscription)).sort()).toEqual(["one_active_per_owner", "one_pending_per_owner"]);
  });

  it("fail when one exists without being unique", async () => {
    await RevenueEntry.collection.dropIndex("paymentId_1");
    await RevenueEntry.collection.createIndex({ paymentId: 1 });
    await expect(ensureMoneyIndexes()).rejects.toThrow();
    await RevenueEntry.collection.dropIndex("paymentId_1");
  });

  it("fail when the data already holds duplicates", async () => {
    await RevenueEntry.collection.drop();
    const paymentId = new mongoose.Types.ObjectId();
    await RevenueEntry.collection.insertMany([{ paymentId }, { paymentId }]);
    await expect(ensureMoneyIndexes()).rejects.toThrow(/duplicate key/);
    await RevenueEntry.collection.deleteMany({});
    await ensureMoneyIndexes();
  });
});
