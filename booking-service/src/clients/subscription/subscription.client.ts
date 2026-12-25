/** What this service asks of the subscription service, which holds owners' plans. */
export abstract class SubscriptionClient {
  /** Whether the owner has a live plan. Without one they cannot take bookings or walk-ins. */
  abstract ownerSubscribed(ownerId: string): Promise<boolean>;
}
