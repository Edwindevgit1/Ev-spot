import type { IUser } from "../../../auth/models/user/user.model.js";

/** DB operations for a user's own profile. Business rules live in the service. */
export interface IUserProfileRepository {
  findById(userId: string): Promise<IUser | null>;
  /** Sets or removes (undefined) the given profile fields and returns the updated account. */
  updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<IUser | null>;
}
