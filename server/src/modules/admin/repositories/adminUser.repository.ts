import mongoose from "mongoose";
import { type IUser, User } from "../../auth/models/user/user.model.js";
import type { IAdminUserRepository } from "../interfaces/repository/IAdminUserRepository.js";

export class AdminUserRepository implements IAdminUserRepository {
  async findDetails(userId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findById(userId);
  }

  async listNames(userIds: string[]): Promise<Pick<IUser, "_id" | "name" | "role">[]> {
    const ids = userIds.filter((id) => mongoose.isValidObjectId(id));
    if (ids.length === 0) return [];
    return await User.find({ _id: { $in: ids } }, { name: 1, role: 1 });
  }
}
