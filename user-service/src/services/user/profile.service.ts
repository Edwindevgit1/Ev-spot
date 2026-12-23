import { ERROR_CODES } from "@/constants/errorCodes";
import { FIELD_MESSAGES, USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IUpdateProfileRequestDTO } from "@/dtos/user.dto";
import { AppError } from "@/errors/AppError";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IAuthServiceClient } from "@/interfaces/service/clients/IAuthServiceClient";
import type { IProfileService } from "@/interfaces/service/user/IProfileService";
import type { IUser } from "@/models/user/user.model";
import type { AccountNotices } from "@/services/notice/accountNotices";

export class ProfileService implements IProfileService {
  constructor(
    private _users: IUserRepository,
    private _auth: IAuthServiceClient,
    private _notices: AccountNotices,
  ) {}

  async getProfile(userId: string): Promise<{ user: IUser; hasPassword: boolean }> {
    const user = await this._users.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return { user, hasPassword: (await this._auth.credentials(userId)).hasPassword };
  }

  async updateProfile(userId: string, data: IUpdateProfileRequestDTO): Promise<{ user: IUser; hasPassword: boolean }> {
    if (data.name === undefined && data.phone === undefined) {
      throw new AppError(USER_MESSAGES.NOTHING_TO_UPDATE, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    const { user } = await this.getProfile(userId);

    const set: { name?: string; phone?: string } = {};
    const unset: { phone?: true } = {};
    if (data.name !== undefined) set.name = data.name;
    if (data.phone !== undefined) {
      if (data.phone === "") {
        // Station owners are contacted on this number, so they cannot clear it.
        if (user.role === "owner") throw new AppError(FIELD_MESSAGES.PHONE_REQUIRED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { phone: FIELD_MESSAGES.PHONE_REQUIRED });
        unset.phone = true;
      } else {
        set.phone = data.phone;
      }
    }

    const updated = await this._users.updateProfile(userId, set, unset);
    if (!updated) throw new AppError(USER_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    await this._notices.deliver(updated);
    return this.getProfile(userId);
  }
}
