import type { IUserRepository } from "../../interfaces/repository/IUserRepository.js";
import { type IUser, User } from "../../models/user/user.model.js";
import { BaseRepository } from "../base.repository.js";

// This file only talks to MongoDB. Business rules live in the service layer.
export class UserRepository extends BaseRepository<IUser> implements IUserRepository {
  constructor() {
    super(User);
  }

  async findById(userId: string): Promise<IUser | null> {
    return await User.findById(userId).select("+passwordHash");
  }

  async findByEmail(email: string): Promise<IUser | null> {
    // The hash is selected only so the mapper can tell whether a password exists. It is never returned.
    return await User.findOne({ email }).select("+passwordHash");
  }

  async findByEmailWithPassword(email: string): Promise<IUser | null> {
    return await User.findOne({ email }).select("+passwordHash");
  }

  async linkGoogleId(userId: string, googleId: string): Promise<void> {
    await User.updateOne({ _id: userId }, { $set: { googleId } });
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await User.updateOne({ _id: userId }, { $set: { passwordHash } });
  }

  async existsByEmail(email: string): Promise<boolean> {
    return (await User.exists({ email })) !== null;
  }

}
