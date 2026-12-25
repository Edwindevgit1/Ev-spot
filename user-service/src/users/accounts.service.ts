import { HttpStatus, Injectable } from "@nestjs/common";
import { AccountNoticesService } from "../account-notices/account-notices.service";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES, USER_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { User } from "./domain/user";
import type { CreateAccountDto } from "./dto/create-account.dto";
import { type UserOverview, UserRepository } from "./infrastructure/persistence/user.repository";

/** The most accounts one bulk lookup answers. Callers with more ask in batches. */
export const MAX_LOOKUP = 100;
/** How many of the newest accounts the dashboard is told of. */
const RECENT_LIMIT = 5;

/** Accounts, for the other services. */
@Injectable()
export class AccountsService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly accountNoticesService: AccountNoticesService,
  ) {}

  /** Creates the account, or returns the one that already has this email (a retried sign-up). Owners start pending. */
  async create(data: CreateAccountDto): Promise<{ user: User; created: boolean }> {
    const result = await this.userRepository.createOrFind({
      name: data.name,
      email: data.email,
      ...(data.phone ? { phone: data.phone } : {}),
      role: data.role,
      ...(data.role === "owner" ? { ownerStatus: "pending" as const } : {}),
      emailVerified: true,
    });
    // Welcomes them.
    if (result.created) await this.accountNoticesService.deliver(result.user);
    return result;
  }

  /** The accounts that exist among these ids (at most MAX_LOOKUP). Ids with no account are left out. */
  async getMany(userIds: string[]): Promise<User[]> {
    if (userIds.length === 0 || userIds.length > MAX_LOOKUP) {
      throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { ids: USER_MESSAGES.LOOKUP_IDS });
    }
    return await this.userRepository.findByIds(userIds);
  }

  /** Every station owner. */
  async listOwners(): Promise<User[]> {
    return await this.userRepository.listOwners();
  }

  /** The account figures for the admin dashboard. */
  async overview(since: Date): Promise<UserOverview> {
    return await this.userRepository.overview(since, RECENT_LIMIT);
  }

  async get(userId: string): Promise<User> {
    const user = await this.userRepository.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return user;
  }
}
