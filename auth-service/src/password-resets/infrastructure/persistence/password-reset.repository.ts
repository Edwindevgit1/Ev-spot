import type { PasswordReset } from "../../domain/password-reset";

export abstract class PasswordResetRepository {
  abstract findByEmail(email: string): Promise<PasswordReset | null>;

  /** Stores a reset, replacing any earlier one for the same email. */
  abstract save(data: PasswordReset): Promise<void>;

  abstract incrementAttempts(email: string): Promise<void>;

  /** Marks the code as verified by storing the hash of the one-time token. */
  abstract setResetToken(email: string, tokenHash: string, expiresAt: Date): Promise<void>;

  abstract deleteByEmail(email: string): Promise<void>;
}
