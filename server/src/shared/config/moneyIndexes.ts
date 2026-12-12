/*
 * The unique indexes that stop money being taken, recorded or counted twice. Mongoose builds them in the background and only
 * reports a failure as an event, so the server builds and checks them before it takes requests. It never drops an index.
 */
import type { Model } from "mongoose";
import {
  CommissionTransaction,
  GatewayCaptureReview,
  GatewayPaymentClaim,
  OwnerSubscription,
  RevenueEntry,
  SubscriptionPayment,
  SubscriptionPlan,
} from "../../modules/subscription/models/subscription.model.js";
import { Wallet, WalletTransaction } from "../../modules/wallet/models/wallet.model.js";

const MODELS = [
  Wallet,
  WalletTransaction,
  SubscriptionPlan,
  OwnerSubscription,
  SubscriptionPayment,
  RevenueEntry,
  CommissionTransaction,
  GatewayCaptureReview,
  GatewayPaymentClaim,
] as unknown as Model<unknown>[];

/** Throws when one cannot be built: the data already holds duplicates, or an index on the same fields differs from it. */
export async function ensureMoneyIndexes(): Promise<void> {
  for (const model of MODELS) await model.createIndexes();
}
