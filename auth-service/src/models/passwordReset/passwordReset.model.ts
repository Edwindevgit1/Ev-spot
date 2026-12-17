import mongoose, { type Document, type Model, Schema } from "mongoose";

/** What one password reset holds. One row per email: asking again replaces it. */
export interface IPasswordResetData {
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

export interface IPasswordReset extends Document, IPasswordResetData {
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `auth_password_resets`. Owned by the auth feature. Purged by MongoDB after `expiresAt`. */
const passwordResetSchema = new Schema<IPasswordReset>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    codeHash: { type: String, required: true },
    otpExpiresAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0 },
    sentAt: { type: Date, required: true },
    resetTokenHash: { type: String },
    resetTokenExpiresAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "auth_password_resets" },
);
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const PasswordReset: Model<IPasswordReset> = (mongoose.models.PasswordReset as Model<IPasswordReset> | undefined) ?? mongoose.model<IPasswordReset>("PasswordReset", passwordResetSchema);
