/** Makes and checks sign-up codes. Pure functions, no database. */
export interface IOtpService {
  /** A new random code with OTP_LENGTH digits. */
  generate(): string;
  /** Keyed hash of a code for one sign-up (keyed by its email). Storing this, never the code, is what keeps codes safe if the database leaks. */
  hash(subject: string, code: string): string;
  /** Constant-time comparison against a stored hash. */
  matches(subject: string, code: string, storedHash: string): boolean;
}
