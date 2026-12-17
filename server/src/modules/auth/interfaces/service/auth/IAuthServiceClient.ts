/** What this server asks of the auth service (auth-service/). */
export interface IAuthServiceClient {
  /** Ends every session of an account, on every device. Never throws: see AuthServiceClient. */
  revokeSessions(userId: string): Promise<void>;
}
