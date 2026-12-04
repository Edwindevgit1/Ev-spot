import type { IUser } from "../../models/user/user.model.js";

/** What the service layer may ask of the user store. Only DB operations, no business rules. */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
  /** The hash is selected only so callers can tell whether a password exists. Never return it. */
  findByEmail(email: string): Promise<IUser | null>;
  /** With the password hash, for login only. */
  findByEmailWithPassword(email: string): Promise<IUser | null>;
  existsByEmail(email: string): Promise<boolean>;
  create(userData: Partial<IUser>): Promise<IUser>;
  /** Stores the Google account ID on an existing account (first Google sign-in with that email). */
  linkGoogleId(userId: string, googleId: string): Promise<void>;
  /** Stores a new password hash (password reset). */
  updatePassword(userId: string, passwordHash: string): Promise<void>;
}
