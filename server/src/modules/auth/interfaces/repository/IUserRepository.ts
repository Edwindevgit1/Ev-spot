import type { IUser } from "../../models/user/user.model.js";

/** What the other modules may ask of this server's copy of accounts. Only the user service changes accounts. */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
}
