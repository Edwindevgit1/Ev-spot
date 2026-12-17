import type { IUser } from "../../models/user/user.model.js";

/** What the other modules may ask of the account store. Signing up, passwords and Google links are the auth service's. */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
  existsByEmail(email: string): Promise<boolean>;
  create(userData: Partial<IUser>): Promise<IUser>;
}
