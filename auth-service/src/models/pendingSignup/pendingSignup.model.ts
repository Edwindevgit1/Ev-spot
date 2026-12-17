import mongoose, { type Document, type Model, Schema } from "mongoose";
import type { Role } from "@/models/user/user.model";

/** A sign-up code. Only a keyed hash is stored, never the 6 digits. */
export interface IPendingSignupOtp {
  codeHash: string;
  expiresAt: Date;
  /** Wrong guesses against the current code. */
  attempts: number;
  /** When the current code was sent. Drives the resend cooldown. */
  sentAt: Date;
}

/** What a sign-up holds until its code is entered. Nothing here is an account yet. */
export interface IPendingSignupData {
  name: string;
  email: string;
  phone?: string;
  /** bcrypt hash of the password chosen at sign-up. Absent for a Google sign-up. */
  passwordHash?: string;
  /** Google account ID, when the sign-up came from "Continue with Google". */
  googleId?: string;
  role: Exclude<Role, "admin">;
  otp: IPendingSignupOtp;
  /** When this unfinished sign-up is purged. Set on every sign-up attempt. */
  expiresAt: Date;
}

export interface IPendingSignup extends Document, IPendingSignupData {
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `auth_pending_signups`. Owned by the auth feature. A row becomes a user only after its code is verified. */
const pendingSignupSchema = new Schema<IPendingSignup>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 16 },
    passwordHash: {
      type: String,
      required: function (this: IPendingSignup) {
        return !this.googleId;
      },
    },
    googleId: { type: String },
    role: { type: String, enum: ["user", "owner"], required: true },
    otp: {
      type: new Schema<IPendingSignupOtp>(
        {
          codeHash: { type: String, required: true },
          expiresAt: { type: Date, required: true },
          attempts: { type: Number, required: true, default: 0 },
          sentAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "auth_pending_signups" },
);
// MongoDB purges abandoned sign-ups on its own.
pendingSignupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const PendingSignup: Model<IPendingSignup> = (mongoose.models.PendingSignup as Model<IPendingSignup> | undefined) ?? mongoose.model<IPendingSignup>("PendingSignup", pendingSignupSchema);
