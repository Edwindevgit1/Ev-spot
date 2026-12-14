import { User, type IUser, type Role } from "../../auth/models/user/user.model.js";
import mongoose from "mongoose";
import type { IAdminUserRepository } from "../interfaces/repository/IAdminUserRepository.js";

export class AdminUserRepository implements IAdminUserRepository {
  async listUsers(): Promise<IUser[]> {
    return await User.find({}).sort({ createdAt: -1 });
  }

  async findDetails(userId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findById(userId);
  }

  async listNames(userIds: string[]): Promise<Pick<IUser, "_id" | "name" | "role">[]> {
    const ids = userIds.filter((id) => mongoose.isValidObjectId(id));
    if (ids.length === 0) return [];
    return await User.find({ _id: { $in: ids } }, { name: 1, role: 1 });
  }

  async findById(userId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findById(userId).select("+passwordHash");
  }

  async setRole(userId: string, role: Role): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findByIdAndUpdate(userId, { $set: { role } }, { returnDocument: "after" });
  }

  async setUserBlocked(userId: string, blocked: boolean): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findOneAndUpdate({ _id: userId, role: { $ne: "admin" } }, { $set: { blocked } }, { returnDocument: "after" });
  }

  async setAdminBlocked(userId: string, blocked: boolean): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await User.findOneAndUpdate({ _id: userId, role: "admin" }, { $set: { blocked } }, { returnDocument: "after" });
  }
}
