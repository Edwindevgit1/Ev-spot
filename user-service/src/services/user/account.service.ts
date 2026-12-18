import { ERROR_CODES } from "@/constants/errorCodes";
import { USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICreateAccountRequestDTO } from "@/dtos/user.dto";
import { AppError } from "@/errors/AppError";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IAccountService } from "@/interfaces/service/user/IAccountService";
import type { IUser } from "@/models/user/user.model";
import type { AccountSync } from "@/services/sync/accountSync";

export class AccountService implements IAccountService {
  constructor(
    private _users: IUserRepository,
    private _sync: AccountSync,
  ) {}

  async create(data: ICreateAccountRequestDTO): Promise<{ user: IUser; created: boolean }> {
    const result = await this._users.createOrFind({
      name: data.name,
      email: data.email,
      ...(data.phone ? { phone: data.phone } : {}),
      role: data.role,
      ...(data.role === "owner" ? { ownerStatus: "pending" as const } : {}),
      emailVerified: true,
    });
    // The server welcomes a new account when its copy arrives.
    if (result.created) await this._sync.deliver(result.user);
    return result;
  }

  async get(userId: string): Promise<IUser> {
    const user = await this._users.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return user;
  }
}
