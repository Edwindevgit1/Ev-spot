import { ERROR_CODES } from "@/constants/errorCodes";
import { COMMON_MESSAGES, USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICreateAccountRequestDTO } from "@/dtos/user.dto";
import { AppError } from "@/errors/AppError";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IAccountService } from "@/interfaces/service/user/IAccountService";
import type { IUser } from "@/models/user/user.model";
import type { AccountNotices } from "@/services/notice/accountNotices";

/** The most accounts one bulk lookup answers. Callers with more ask in batches. */
export const MAX_LOOKUP = 100;
/** How many of the newest accounts the dashboard is told of. */
const RECENT_LIMIT = 5;

export class AccountService implements IAccountService {
  constructor(
    private _users: IUserRepository,
    private _notices: AccountNotices,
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
    // Welcomes them.
    if (result.created) await this._notices.deliver(result.user);
    return result;
  }

  async getMany(userIds: string[]): Promise<IUser[]> {
    if (userIds.length === 0 || userIds.length > MAX_LOOKUP) {
      throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { ids: USER_MESSAGES.LOOKUP_IDS });
    }
    return await this._users.findByIds(userIds);
  }

  async listOwners(): Promise<IUser[]> {
    return await this._users.listOwners();
  }

  async overview(since: Date): Promise<{ drivers: number; owners: number; newDrivers: number; recent: IUser[] }> {
    return await this._users.overview(since, RECENT_LIMIT);
  }

  async get(userId: string): Promise<IUser> {
    const user = await this._users.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return user;
  }
}
