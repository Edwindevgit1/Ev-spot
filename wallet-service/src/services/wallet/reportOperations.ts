/*
 * What the money reconciliation report (the payment service's) reads of wallets and their history: raw documents in id
 * order, a page at a time, only the fields it compares. No schema defaults are applied and nothing is written.
 */
import { Wallet, WalletTransaction } from "../../models/wallet.model";
import type { WalletOperation } from "./walletOperations";

/** The most records one call answers. */
export const REPORT_PAGE = 2000;

const WALLET_FIELDS = {
  userId: 1,
  balancePaise: 1,
  updatedAt: 1,
  "requestHolds.key": 1,
  "requestHolds.state": 1,
  "requestHolds.cycle": 1,
  "requestHolds.at": 1,
  "requestHolds.bookingId": 1,
  "requestHolds.owesLines": 1,
  "energyMarkers.key": 1,
  "energyMarkers.amountPaise": 1,
  "energyMarkers.at": 1,
  "energyMarkers.settled": 1,
};
const LINE_FIELDS = { userId: 1, type: 1, direction: 1, amountPaise: 1, bookingId: 1, requestKey: 1, note: 1, createdAt: 1 };

/** One page after `after`, of one account's records when `userId` is given. */
async function page(model: typeof Wallet | typeof WalletTransaction, projection: Record<string, number>, after: unknown, limit: unknown, userId: unknown) {
  const size = Math.min(Math.max(Number(limit) || REPORT_PAGE, 1), REPORT_PAGE);
  return await model.collection
    .find({ ...(userId ? { userId } : {}), ...(after ? { _id: { $gt: after as never } } : {}) }, { projection })
    .sort({ _id: 1 })
    .limit(size)
    .toArray();
}

export const reportOperations: [string, WalletOperation][] = [
  ["records.wallets", (after, limit, userId) => page(Wallet, WALLET_FIELDS, after, limit, userId)],
  ["records.lines", (after, limit, userId) => page(WalletTransaction, LINE_FIELDS, after, limit, userId)],
  ["records.count", async () => (await Wallet.collection.estimatedDocumentCount()) + (await WalletTransaction.collection.estimatedDocumentCount())],
];
