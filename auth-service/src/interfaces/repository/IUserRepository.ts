import type { IUser } from "@/models/user/user.model";

/**
 * What the service layer may ask of the account store: the user service for the person, this service's database for the
 * credentials. Only data operations, no business rules.
 */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
  /** The hash is included only so callers can tell whether a password exists. Never return it. */
  findByEmail(email: string): Promise<IUser | null>;
  /** With the password hash, for login only. */
  findByEmailWithPassword(email: string): Promise<IUser | null>;
  /** True when the email has credentials here, so it can sign in. */
  existsByEmail(email: string): Promise<boolean>;
  /** Creates the account in the user service, then its credentials here. A second set for one account or email fails with code 11000. */
  create(userData: Partial<IUser>): Promise<IUser>;
  /** Stores the Google account ID on an existing account (first Google sign-in with that email). */
  linkGoogleId(userId: string, googleId: string): Promise<void>;
  updatePassword(userId: string, passwordHash: string): Promise<void>;
}
