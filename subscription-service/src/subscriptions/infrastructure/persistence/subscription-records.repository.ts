/**
 * What the money reconciliation report (the payment service's) reads of owners' subscriptions: records in id order, a page
 * at a time, only the fields it compares. Nothing is written.
 */
export abstract class SubscriptionRecordsRepository {
  /** The arguments come from another service as they are. */
  abstract subscriptions(after: unknown, limit: unknown): Promise<object[]>;

  abstract count(): Promise<number>;
}
