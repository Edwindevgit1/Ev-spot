/** What one password reset holds. One per email: asking again replaces it. */
export class PasswordReset {
  email: string;
  /** Keyed hash of the emailed code. The code itself is never stored. */
  codeHash: string;
  otpExpiresAt: Date;
  /** Wrong guesses against the current code. */
  attempts: number;
  /** When the current code was sent. Drives the resend cooldown. */
  sentAt: Date;
  /** Set once the code is verified: a hash of the one-time token that lets the new password be saved. */
  resetTokenHash?: string;
  resetTokenExpiresAt?: Date;
  /** When this reset is purged, used or not. */
  expiresAt: Date;
}
