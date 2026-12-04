import type { IPendingSignup, IPendingSignupData, IPendingSignupOtp } from "../../models/pending-signup/pendingSignup.model.js";

/** What the service layer may ask of the pending sign-up store. Only DB operations, no business rules. */
export interface IPendingSignupRepository {
  findByEmail(email: string): Promise<IPendingSignup | null>;
  /** Stores a sign-up, replacing any earlier unfinished sign-up for the same email. */
  save(data: IPendingSignupData): Promise<void>;
  /** Stores a new code and resets its attempt count. */
  setOtp(email: string, otp: IPendingSignupOtp): Promise<void>;
  incrementOtpAttempts(email: string): Promise<void>;
  deleteByEmail(email: string): Promise<void>;
}
