/**
 * What the money reconciliation report (the payment service's) reads of wallets and their history: records in id order, a
 * page at a time, only the fields it compares. Nothing is written.
 */
export abstract class WalletRecordsRepository {
  /** The page after `after`, of one account's records when `userId` is given. */
  abstract wallets(after: unknown, limit: unknown, userId: unknown): Promise<object[]>;

  abstract lines(after: unknown, limit: unknown, userId: unknown): Promise<object[]>;

  /** Wallets and lines together. */
  abstract count(): Promise<number>;
}
