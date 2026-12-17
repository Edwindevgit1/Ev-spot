import mongoose, { type Document, type Model, Schema } from "mongoose";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface IUser extends Document {
  name: string;
  email: string;
  /** Mobile number, digits with an optional leading +. Required for owners. */
  phone?: string;
  /** bcrypt hash. Excluded from queries unless asked for (see UserRepository.findByEmailWithPassword). Absent for Google-only accounts. */
  passwordHash?: string;
  /** Google account ID (the token's sub). Set when the account signed up or logged in with Google. */
  googleId?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: "pending" | "approved" | "rejected";
  /** A blocked account cannot log in or refresh its session until an admin unblocks it. */
  blocked?: boolean;
  /** Only on admin accounts. A super admin manages other admins (make, remove, block). Set with the superadmin:grant script. */
  superAdmin?: boolean;
  /** Must be true before the account can log in. An account is only created after its code is verified, so new accounts always have it. */
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `auth_users`. Created and secured by the auth module; the user module reads it and edits profile fields only. */
const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 16 },
    // Google-only accounts have no password. Everything else still needs one.
    passwordHash: {
      type: String,
      select: false,
      required: function (this: IUser) {
        return !this.googleId;
      },
    },
    googleId: { type: String, unique: true, sparse: true },
    role: { type: String, enum: ROLES, required: true, default: "user" },
    ownerStatus: { type: String, enum: ["pending", "approved", "rejected"] },
    blocked: { type: Boolean, default: false },
    superAdmin: { type: Boolean, default: false },
    emailVerified: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, collection: "auth_users" },
);

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const User: Model<IUser> = (mongoose.models.User as Model<IUser> | undefined) ?? mongoose.model<IUser>("User", userSchema);
