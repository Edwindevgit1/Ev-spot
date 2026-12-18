import mongoose, { Types } from "mongoose";
import type { IAccountDTO } from "@/dtos/account.dto";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IUserServiceClient } from "@/interfaces/service/user/IUserServiceClient";
import { Credentials, type ICredentials } from "@/models/credentials/credentials.model";
import type { IUser } from "@/models/user/user.model";

/** The account and its credentials, as one. */
const merge = (account: IAccountDTO, credentials: ICredentials): IUser => ({
  _id: new Types.ObjectId(account.id),
  name: account.name,
  email: account.email,
  ...(account.phone ? { phone: account.phone } : {}),
  role: account.role,
  ...(account.ownerStatus ? { ownerStatus: account.ownerStatus } : {}),
  blocked: account.blocked,
  ...(account.superAdmin ? { superAdmin: true } : {}),
  createdAt: new Date(account.createdAt),
  ...(credentials.passwordHash ? { passwordHash: credentials.passwordHash } : {}),
  ...(credentials.googleId ? { googleId: credentials.googleId } : {}),
  emailVerified: credentials.emailVerified,
});

/** Reads the credentials from this service's database, and the person from the user service. */
export class UserRepository implements IUserRepository {
  constructor(private _accounts: IUserServiceClient) {}

  async findById(userId: string): Promise<IUser | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    return await this.withAccount(await Credentials.findById(userId).select("+passwordHash"));
  }

  async findByEmail(email: string): Promise<IUser | null> {
    // The hash is selected only so the mapper can tell whether a password exists. It is never returned.
    return await this.withAccount(await Credentials.findOne({ email: email.trim().toLowerCase() }).select("+passwordHash"));
  }

  async findByEmailWithPassword(email: string): Promise<IUser | null> {
    return await this.findByEmail(email);
  }

  async existsByEmail(email: string): Promise<boolean> {
    return (await Credentials.exists({ email: email.trim().toLowerCase() })) !== null;
  }

  async create(userData: Partial<IUser>): Promise<IUser> {
    // The user service returns the existing account for an email that has one: a sign-up that stopped half way is finished
    // here, and a second sign-up for a finished account fails on the unique credentials below.
    const account = await this._accounts.create({ name: userData.name!, email: userData.email!, ...(userData.phone ? { phone: userData.phone } : {}), role: userData.role! });
    const credentials = await Credentials.create({
      _id: new Types.ObjectId(account.id),
      email: account.email,
      ...(userData.passwordHash ? { passwordHash: userData.passwordHash } : {}),
      ...(userData.googleId ? { googleId: userData.googleId } : {}),
      emailVerified: userData.emailVerified ?? false,
    });
    return merge(account, credentials);
  }

  async linkGoogleId(userId: string, googleId: string): Promise<void> {
    await Credentials.updateOne({ _id: userId }, { $set: { googleId } });
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await Credentials.updateOne({ _id: userId }, { $set: { passwordHash } });
  }

  /** Credentials without an account in the user service count as no account. */
  private async withAccount(credentials: ICredentials | null): Promise<IUser | null> {
    if (!credentials) return null;
    const account = await this._accounts.getById(credentials._id.toString());
    return account ? merge(account, credentials) : null;
  }
}
