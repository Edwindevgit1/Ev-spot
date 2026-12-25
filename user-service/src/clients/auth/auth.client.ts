/** What this service asks of the auth service. */
export abstract class AuthClient {
  /**
   * Ends every session of an account, on every device. Never throws: the account is already blocked or demoted by then, and
   * that is what keeps it out.
   */
  abstract revokeSessions(userId: string): Promise<void>;

  /** Whether the account has a password and a verified email. Throws UPSTREAM_UNAVAILABLE when the auth service does not answer. */
  abstract credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean }>;
}
