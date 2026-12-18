import mongoose, { type Document, type Model, Schema } from "mongoose";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];
export type OwnerStatus = "pending" | "approved" | "rejected";

/**
 * One EV Spot account: who it is and what it may do. The password, Google link and sessions belong to the auth service,
 * under the same id.
 */
export interface IUser extends Document {
  name: string;
  email: string;
  /** Mobile number, digits with an optional leading +. Required for owners. */
  phone?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: OwnerStatus;
  /** A blocked account cannot use EV Spot until an admin unblocks it. */
  blocked?: boolean;
  /** Only on admin accounts. A super admin manages other admins. Set with `npm run superadmin:grant`. */
  superAdmin?: boolean;
  /** Accounts are created only after their email code is entered, so this is true for every one. */
  emailVerified: boolean;
  /**
   * The outbox for the copy of this account that the server keeps. Every change adds 1 to syncVersion in the same update
   * (one document, so it is atomic without a transaction); syncedVersion is the newest version the server has taken.
   * While they differ, the change is sent again (see AccountSync).
   */
  syncVersion: number;
  syncedVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `users` in user_db. Only this service's repositories touch it. */
const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 16 },
    role: { type: String, enum: ROLES, required: true, default: "user" },
    ownerStatus: { type: String, enum: ["pending", "approved", "rejected"] },
    blocked: { type: Boolean, default: false },
    superAdmin: { type: Boolean, default: false },
    emailVerified: { type: Boolean, required: true, default: true },
    syncVersion: { type: Number, required: true, default: 1 },
    syncedVersion: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, collection: "users" },
);
// The outbox relay looks for accounts the server has not taken yet.
userSchema.index({ syncVersion: 1, syncedVersion: 1 });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const User: Model<IUser> = (mongoose.models.User as Model<IUser> | undefined) ?? mongoose.model<IUser>("User", userSchema);
