import mongoose, { type Document, Schema } from "mongoose";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];

/**
 * This server's copy of an EV Spot account. The user service (user-service/) owns accounts and sends every change here
 * (POST /internal/accounts/sync); nothing in this server writes one. It is read on every request (sign-in check, blocked
 * owners, names on bookings). Passwords and sessions are in the auth service and never here.
 */
export interface IUser extends Document {
  name: string;
  email: string;
  /** Mobile number, digits with an optional leading +. Required for owners. */
  phone?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: "pending" | "approved" | "rejected";
  /** A blocked account is refused on its next request. */
  blocked?: boolean;
  /** Only on admin accounts. */
  superAdmin?: boolean;
  emailVerified: boolean;
  /** The user service's version of this copy. A change with a lower or equal version is old and is ignored. */
  syncVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `user_accounts`. Written only by the user module's AccountSyncService. */
const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 16 },
    role: { type: String, enum: ROLES, required: true, default: "user" },
    ownerStatus: { type: String, enum: ["pending", "approved", "rejected"] },
    blocked: { type: Boolean, default: false },
    superAdmin: { type: Boolean, default: false },
    emailVerified: { type: Boolean, required: true, default: false },
    syncVersion: { type: Number },
  },
  { timestamps: true, collection: "user_accounts" },
);

export const User = mongoose.model<IUser>("User", userSchema);
