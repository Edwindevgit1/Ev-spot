/** What this service asks of the user service. */
export abstract class UserClient {
  /** The account's standing, or null when there is no such account. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
  abstract standing(userId: string): Promise<{ blocked: boolean } | null>;
}
