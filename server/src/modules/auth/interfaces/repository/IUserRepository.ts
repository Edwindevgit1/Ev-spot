import type { IUser } from "../../models/user/user.model.js";

/** What the service layer may ask of the user store. Only DB operations, no business rules. */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
  /** Without the password hash. */
  findByEmail(email: string): Promise<IUser | null>;
  /** With the password hash, for login only. */
  findByEmailWithPassword(email: string): Promise<IUser | null>;
  existsByEmail(email: string): Promise<boolean>;
  create(userData: Partial<IUser>): Promise<IUser>;
  /** Stores the Google account ID on an existing account (first Google sign-in with that email). */
  linkGoogleId(userId: string, googleId: string): Promise<void>;
}
