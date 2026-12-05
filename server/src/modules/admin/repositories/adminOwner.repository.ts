import mongoose from "mongoose";
import { type IUser, User } from "../../auth/models/user/user.model.js";
import type { IAdminOwnerRepository } from "../interfaces/repository/IAdminOwnerRepository.js";

export class AdminOwnerRepository implements IAdminOwnerRepository {
  async listOwners(): Promise<IUser[]> {
    const owners = await User.find({ role: "owner" }).sort({ createdAt: -1 });
    // "pending" sorts after "approved" alphabetically, so order in code.
    return owners.sort((a, b) => Number(b.ownerStatus === "pending") - Number(a.ownerStatus === "pending"));
  }

  async approveOwner(ownerId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(ownerId)) return null;
    return await User.findOneAndUpdate({ _id: ownerId, role: "owner" }, { $set: { ownerStatus: "approved" } }, { new: true });
  }

  async setBlocked(ownerId: string, blocked: boolean): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(ownerId)) return null;
    return await User.findOneAndUpdate({ _id: ownerId, role: "owner" }, { $set: { blocked } }, { new: true });
  }

  async rejectOwner(ownerId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(ownerId)) return null;
    return await User.findOneAndUpdate({ _id: ownerId, role: "owner" }, { $set: { ownerStatus: "rejected" } }, { new: true });
  }
}
