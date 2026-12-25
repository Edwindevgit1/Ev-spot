export type AuthConfig = {
  /** Signs the access tokens. The other services verify them, so all need the same value. Also keys the hashes of emailed codes. */
  accessSecret: string;
  accessTtlMinutes: number;
  /** How long a refresh session lives. */
  refreshTtlDays: number;
  bcryptSaltRounds: number;
  /** OAuth client ID from Google Cloud Console. Enables "Continue with Google". Public, not a secret. */
  googleClientId?: string;
};
