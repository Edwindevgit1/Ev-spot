/** What this service asks of the EV Spot server. */
export interface IServerClient {
  /** A new account exists, so the server can welcome it. Never throws: sign-up must not fail because of a greeting. */
  accountCreated(userId: string): Promise<void>;
}
