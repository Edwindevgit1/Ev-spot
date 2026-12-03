import mongoose, { Document, Schema } from "mongoose";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface IUser extends Document {
  name: string;
  email: string;
  /** Mobile number, digits with an optional leading +. Required for owners. */
  phone?: string;
  /** bcrypt hash. Excluded from queries unless asked for (see UserRepository.findByEmailWithPassword). */
  passwordHash?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: "pending" | "approved";
  createdAt: Date;
  updatedAt: Date;
}

/*
 * Collection `auth_users`. The Authentication service is the only service that
 * reads or writes it (one shared MongoDB, one set of collections per service).
 */
const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 16 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true, default: "user" },
    ownerStatus: { type: String, enum: ["pending", "approved"] },
  },
  { timestamps: true, collection: "auth_users" },
);

export const User = mongoose.model<IUser>("User", userSchema);
