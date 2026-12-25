import type { Role } from "../../roles/roles.enum";

/** A sign-up code. Only a keyed hash is stored, never the 6 digits. */
export interface EmailedCode {
  codeHash: string;
  expiresAt: Date;
  /** Wrong guesses against the current code. */
  attempts: number;
  /** When the current code was sent. Drives the resend cooldown. */
  sentAt: Date;
}

/** What a sign-up holds until its code is entered. Nothing here is an account yet. */
export class PendingSignup {
  name: string;
  email: string;
  phone?: string;
  /** bcrypt hash of the password chosen at sign-up. Absent for a Google sign-up. */
  passwordHash?: string;
  /** Google account ID, when the sign-up came from "Continue with Google". */
  googleId?: string;
  role: Exclude<Role, "admin">;
  otp: EmailedCode;
  /** When this unfinished sign-up is purged. Set on every sign-up attempt. */
  expiresAt: Date;
}
