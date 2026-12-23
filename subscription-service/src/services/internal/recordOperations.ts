/*
 * What the money reconciliation report (the payment service's) reads of owners' subscriptions: raw documents in id order, a
 * page at a time, only the fields it compares. No schema defaults are applied and nothing is written.
 */
import { OwnerSubscription } from "../../models/subscription.model";
import type { SubscriptionOperation } from "./subscriptionOperations";

/** The most records one call answers. */
export const RECORDS_PAGE = 2000;

const FIELDS = { ownerId: 1, planType: 1, status: 1, pricing: 1, startDate: 1, expiryDate: 1, endedAt: 1, agreementAcceptedAt: 1, updatedAt: 1 };

export const recordOperations: [string, SubscriptionOperation][] = [
  [
    "records.subscriptions",
    async (after, limit) =>
      await OwnerSubscription.collection
        .find(after ? { _id: { $gt: after as never } } : {}, { projection: FIELDS })
        .sort({ _id: 1 })
        .limit(Math.min(Math.max(Number(limit) || RECORDS_PAGE, 1), RECORDS_PAGE))
        .toArray(),
  ],
  ["records.count", async () => await OwnerSubscription.estimatedDocumentCount()],
];
