import mongoose, { type UpdateQuery } from "mongoose";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import { type INoticed, type IUser, type OwnerStatus, type Role, User } from "@/models/user/user.model";

/** Every change also adds 1 to syncVersion, in the same update. */
const changed = (update: UpdateQuery<IUser>): UpdateQuery<IUser> => ({ ...update, $inc: { syncVersion: 1 } });
const valid = (id: string): boolean => mongoose.isValidObjectId(id);

// This file only talks to MongoDB. Business rules live in the service layer.
export class UserRepository implements IUserRepository {
  async findById(userId: string): Promise<IUser | null> {
    return valid(userId) ? await User.findById(userId) : null;
  }

  async findByIds(userIds: string[]): Promise<IUser[]> {
    return await User.find({ _id: { $in: userIds.filter(valid) } });
  }

  async createOrFind(data: Parameters<IUserRepository["createOrFind"]>[0]): Promise<{ user: IUser; created: boolean }> {
    try {
      return { user: await User.create(data), created: true };
    } catch (e) {
      // The unique email index decides between two requests for one email.
      if ((e as { code?: number }).code !== 11000) throw e;
      const user = await User.findOne({ email: data.email.trim().toLowerCase() });
      if (!user) throw e;
      return { user, created: false };
    }
  }

  async updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<IUser | null> {
    if (!valid(userId)) return null;
    const update: UpdateQuery<IUser> = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    return await User.findByIdAndUpdate(userId, changed(update), { returnDocument: "after", runValidators: true });
  }

  async listUsers(): Promise<IUser[]> {
    return await User.find({}).sort({ createdAt: -1 });
  }

  async listOwners(): Promise<IUser[]> {
    const owners = await User.find({ role: "owner" }).sort({ createdAt: -1 });
    // "pending" sorts after "approved" alphabetically, so order in code.
    return owners.sort((a, b) => Number(b.ownerStatus === "pending") - Number(a.ownerStatus === "pending"));
  }

  async setRole(userId: string, role: Role): Promise<IUser | null> {
    return valid(userId) ? await User.findByIdAndUpdate(userId, changed({ $set: { role } }), { returnDocument: "after" }) : null;
  }

  async setUserBlocked(userId: string, blocked: boolean): Promise<IUser | null> {
    return valid(userId) ? await User.findOneAndUpdate({ _id: userId, role: { $ne: "admin" } }, changed({ $set: { blocked } }), { returnDocument: "after" }) : null;
  }

  async setAdminBlocked(userId: string, blocked: boolean): Promise<IUser | null> {
    return valid(userId) ? await User.findOneAndUpdate({ _id: userId, role: "admin" }, changed({ $set: { blocked } }), { returnDocument: "after" }) : null;
  }

  async setOwnerBlocked(ownerId: string, blocked: boolean): Promise<IUser | null> {
    return valid(ownerId) ? await User.findOneAndUpdate({ _id: ownerId, role: "owner" }, changed({ $set: { blocked } }), { returnDocument: "after" }) : null;
  }

  async setOwnerStatus(ownerId: string, status: OwnerStatus): Promise<IUser | null> {
    return valid(ownerId) ? await User.findOneAndUpdate({ _id: ownerId, role: "owner" }, changed({ $set: { ownerStatus: status } }), { returnDocument: "after" }) : null;
  }

  async findUnsynced(limit: number): Promise<IUser[]> {
    return await User.find({ $expr: { $lt: ["$syncedVersion", "$syncVersion"] } })
      .sort({ updatedAt: 1 })
      .limit(limit);
  }

  async markNoticed(userId: string, version: number, noticed: INoticed): Promise<void> {
    await User.updateOne({ _id: userId, syncedVersion: { $lt: version } }, { $set: { syncedVersion: version, noticed } }, { timestamps: false });
  }

  async overview(since: Date, limit: number): Promise<{ drivers: number; owners: number; newDrivers: number; recent: IUser[] }> {
    const [drivers, owners, newDrivers, recent] = await Promise.all([
      User.countDocuments({ role: "user" }),
      User.countDocuments({ role: "owner" }),
      User.countDocuments({ role: "user", createdAt: { $gte: since } }),
      User.find({ role: { $in: ["user", "owner"] } })
        .sort({ createdAt: -1 })
        .limit(limit),
    ]);
    return { drivers, owners, newDrivers, recent };
  }
}
