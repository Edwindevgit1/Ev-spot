import type { IPasswordReset, IPasswordResetData } from "../../models/password-reset/passwordReset.model.js";

/** What the service layer may ask of the password reset store. Only DB operations, no business rules. */
export interface IPasswordResetRepository {
  findByEmail(email: string): Promise<IPasswordReset | null>;
  /** Stores a reset, replacing any earlier one for the same email. */
  save(data: IPasswordResetData): Promise<void>;
  incrementAttempts(email: string): Promise<void>;
  /** Marks the code as verified by storing the hash of the one-time token. */
  setResetToken(email: string, tokenHash: string, expiresAt: Date): Promise<void>;
  deleteByEmail(email: string): Promise<void>;
}
