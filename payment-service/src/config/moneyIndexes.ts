/*
 * The unique indexes that stop plan and top-up money being taken, recorded or counted twice. Mongoose builds them in the background
 * and only reports a failure as an event, so they are built and checked before the first request. It never drops an index.
 */
import { PAYMENT_MODELS } from "../models/payment.model";
import { WalletTopUp } from "../models/walletTopUp.model";

/** Throws when one cannot be built: the data already holds duplicates, or an index on the same fields differs from it. */
export async function ensureMoneyIndexes(): Promise<void> {
  for (const model of [...PAYMENT_MODELS, WalletTopUp]) await model.createIndexes();
}
