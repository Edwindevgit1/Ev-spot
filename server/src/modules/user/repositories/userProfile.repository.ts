import { type IUser, User } from "../../auth/models/user/user.model.js";
import type { IUserProfileRepository } from "../interfaces/repository/IUserProfileRepository.js";

// Only talks to MongoDB. The hash is selected so the mapper can report `hasPassword`; it is never returned.
export class UserProfileRepository implements IUserProfileRepository {
  async findById(userId: string): Promise<IUser | null> {
    return await User.findById(userId).select("+passwordHash");
  }

  async updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<IUser | null> {
    const update: Record<string, unknown> = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    return await User.findByIdAndUpdate(userId, update, { new: true, runValidators: true }).select("+passwordHash");
  }
}
