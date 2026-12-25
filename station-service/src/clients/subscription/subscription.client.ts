export interface LiveOwner {
  ownerId: string;
  /** When the plan ends by itself. Null: it runs until it is cancelled. */
  expiresAt: Date | null;
}

/** What this service asks of the subscription service. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class SubscriptionClient {
  abstract ownerHasLiveSubscription(ownerId: string): Promise<boolean>;

  abstract liveOwners(): Promise<LiveOwner[]>;
}
