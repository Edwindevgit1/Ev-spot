import { HttpStatus, Injectable } from "@nestjs/common";
import { AccountNoticesService } from "../account-notices/account-notices.service";
import { AuthClient } from "../clients/auth/auth.client";
import { ERROR_CODES } from "../constants/error-codes";
import { FIELD_MESSAGES, USER_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { User } from "./domain/user";
import type { UpdateProfileDto } from "./dto/update-profile.dto";
import { UserRepository } from "./infrastructure/persistence/user.repository";

/** A person's own account. */
@Injectable()
export class ProfileService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly authClient: AuthClient,
    private readonly accountNoticesService: AccountNoticesService,
  ) {}

  async getProfile(userId: string): Promise<{ user: User; hasPassword: boolean }> {
    const user = await this.userRepository.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return { user, hasPassword: (await this.authClient.credentials(userId)).hasPassword };
  }

  /** Name and phone only. Owners cannot remove their phone number. */
  async updateProfile(userId: string, data: UpdateProfileDto): Promise<{ user: User; hasPassword: boolean }> {
    if (data.name === undefined && data.phone === undefined) {
      throw new AppError(USER_MESSAGES.NOTHING_TO_UPDATE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    const { user } = await this.getProfile(userId);

    const set: { name?: string; phone?: string } = {};
    const unset: { phone?: true } = {};
    if (data.name !== undefined) set.name = data.name;
    if (data.phone !== undefined) {
      if (data.phone === "") {
        // Station owners are contacted on this number, so they cannot clear it.
        if (user.role === "owner") throw new AppError(FIELD_MESSAGES.PHONE_REQUIRED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { phone: FIELD_MESSAGES.PHONE_REQUIRED });
        unset.phone = true;
      } else {
        set.phone = data.phone;
      }
    }

    const updated = await this.userRepository.updateProfile(userId, set, unset);
    if (!updated) throw new AppError(USER_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    await this.accountNoticesService.deliver(updated);
    return this.getProfile(userId);
  }
}
