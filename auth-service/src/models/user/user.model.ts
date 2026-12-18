import type { Types } from "mongoose";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];

/**
 * An account as this service works with it: the person, from the user service (user-service/), and their credentials,
 * from this service's own database. Put together by UserRepository; never stored in one place.
 */
export interface IUser {
  _id: Types.ObjectId;
  // ---- from the user service ----
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  /** A blocked account cannot log in or refresh its session until an admin unblocks it. */
  blocked?: boolean;
  superAdmin?: boolean;
  createdAt: Date;
  // ---- from auth_credentials ----
  /** bcrypt hash. Absent for Google-only accounts. Never returned by the API. */
  passwordHash?: string;
  /** Google account ID (the token's sub). Set when the account signed up or logged in with Google. */
  googleId?: string;
  /** Must be true before the account can log in. */
  emailVerified: boolean;
}
