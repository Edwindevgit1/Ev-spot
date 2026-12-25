import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId as valid, type Model, type UpdateQuery } from "mongoose";
import type { Role } from "../../../../../roles/roles.enum";
import type { Noticed, OwnerStatus, User } from "../../../../domain/user";
import type { NewUser, UserOverview, UserRepository } from "../../user.repository";
import { UserSchemaClass } from "../entities/user.schema";
import { UserMapper } from "../mappers/user.mapper";

/** Every change also adds 1 to syncVersion, in the same update. */
const changed = (update: UpdateQuery<UserSchemaClass>): UpdateQuery<UserSchemaClass> => ({ ...update, $inc: { syncVersion: 1 } });
const found = (user: UserSchemaClass | null): User | null => (user ? UserMapper.toDomain(user) : null);

@Injectable()
export class UserDocumentRepository implements UserRepository {
  constructor(@InjectModel(UserSchemaClass.name) private readonly userModel: Model<UserSchemaClass>) {}

  async findById(userId: string): Promise<User | null> {
    return valid(userId) ? found(await this.userModel.findById(userId)) : null;
  }

  async findByIds(userIds: string[]): Promise<User[]> {
    return (await this.userModel.find({ _id: { $in: userIds.filter(valid) } })).map(UserMapper.toDomain);
  }

  async createOrFind(data: NewUser): Promise<{ user: User; created: boolean }> {
    try {
      return { user: UserMapper.toDomain(await this.userModel.create(data)), created: true };
    } catch (e) {
      // The unique email index decides between two requests for one email.
      if ((e as { code?: number }).code !== 11000) throw e;
      const user = await this.userModel.findOne({ email: data.email.trim().toLowerCase() });
      if (!user) throw e;
      return { user: UserMapper.toDomain(user), created: false };
    }
  }

  async updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<User | null> {
    if (!valid(userId)) return null;
    const update: UpdateQuery<UserSchemaClass> = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    return found(await this.userModel.findByIdAndUpdate(userId, changed(update), { returnDocument: "after", runValidators: true }));
  }

  async listUsers(): Promise<User[]> {
    return (await this.userModel.find({}).sort({ createdAt: -1 })).map(UserMapper.toDomain);
  }

  async listOwners(): Promise<User[]> {
    const owners = await this.userModel.find({ role: "owner" }).sort({ createdAt: -1 });
    // "pending" sorts after "approved" alphabetically, so order in code.
    return owners.sort((a, b) => Number(b.ownerStatus === "pending") - Number(a.ownerStatus === "pending")).map(UserMapper.toDomain);
  }

  async setRole(userId: string, role: Role): Promise<User | null> {
    return valid(userId) ? found(await this.userModel.findByIdAndUpdate(userId, changed({ $set: { role } }), { returnDocument: "after" })) : null;
  }

  async setUserBlocked(userId: string, blocked: boolean): Promise<User | null> {
    return valid(userId) ? found(await this.userModel.findOneAndUpdate({ _id: userId, role: { $ne: "admin" } }, changed({ $set: { blocked } }), { returnDocument: "after" })) : null;
  }

  async setAdminBlocked(userId: string, blocked: boolean): Promise<User | null> {
    return valid(userId) ? found(await this.userModel.findOneAndUpdate({ _id: userId, role: "admin" }, changed({ $set: { blocked } }), { returnDocument: "after" })) : null;
  }

  async setOwnerBlocked(ownerId: string, blocked: boolean): Promise<User | null> {
    return valid(ownerId) ? found(await this.userModel.findOneAndUpdate({ _id: ownerId, role: "owner" }, changed({ $set: { blocked } }), { returnDocument: "after" })) : null;
  }

  async setOwnerStatus(ownerId: string, status: OwnerStatus): Promise<User | null> {
    return valid(ownerId) ? found(await this.userModel.findOneAndUpdate({ _id: ownerId, role: "owner" }, changed({ $set: { ownerStatus: status } }), { returnDocument: "after" })) : null;
  }

  async findUnsynced(limit: number): Promise<User[]> {
    const waiting = await this.userModel
      .find({ $expr: { $lt: ["$syncedVersion", "$syncVersion"] } })
      .sort({ updatedAt: 1 })
      .limit(limit);
    return waiting.map(UserMapper.toDomain);
  }

  async markNoticed(userId: string, version: number, noticed: Noticed): Promise<void> {
    await this.userModel.updateOne({ _id: userId, syncedVersion: { $lt: version } }, { $set: { syncedVersion: version, noticed } }, { timestamps: false });
  }

  async overview(since: Date, limit: number): Promise<UserOverview> {
    const [drivers, owners, newDrivers, recent] = await Promise.all([
      this.userModel.countDocuments({ role: "user" }),
      this.userModel.countDocuments({ role: "owner" }),
      this.userModel.countDocuments({ role: "user", createdAt: { $gte: since } }),
      this.userModel
        .find({ role: { $in: ["user", "owner"] } })
        .sort({ createdAt: -1 })
        .limit(limit),
    ]);
    return { drivers, owners, newDrivers, recent: recent.map(UserMapper.toDomain) };
  }
}
