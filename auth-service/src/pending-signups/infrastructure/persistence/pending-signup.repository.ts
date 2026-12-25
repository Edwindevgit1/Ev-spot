import type { EmailedCode, PendingSignup } from "../../domain/pending-signup";

export abstract class PendingSignupRepository {
  abstract findByEmail(email: string): Promise<PendingSignup | null>;

  /** Stores a sign-up, replacing any earlier unfinished sign-up for the same email. */
  abstract save(data: PendingSignup): Promise<void>;

  /** Stores a new code and resets its attempt count. */
  abstract setOtp(email: string, otp: EmailedCode): Promise<void>;

  abstract incrementOtpAttempts(email: string): Promise<void>;

  abstract deleteByEmail(email: string): Promise<void>;
}
