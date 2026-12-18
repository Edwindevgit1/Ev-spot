/** What this service asks of the auth service. */
export interface IAuthServiceClient {
  /** Ends every session of an account, on every device. Never throws: see AuthServiceClient. */
  revokeSessions(userId: string): Promise<void>;
  /** Whether the account has a password and a verified email. Throws UPSTREAM_UNAVAILABLE when the auth service does not answer. */
  credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean }>;
}
