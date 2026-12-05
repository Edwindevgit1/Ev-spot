import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { AUTH_MESSAGES, FIELD_MESSAGES, USER_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IUser } from "../../auth/models/user/user.model.js";
import type { IUpdateProfileRequestDTO } from "../dtos/user.dto.js";
import type { IUserProfileRepository } from "../interfaces/repository/IUserProfileRepository.js";
import type { IUserService } from "../interfaces/service/IUserService.js";

export class UserService implements IUserService {
  constructor(private _users: IUserProfileRepository) {}

  async getProfile(userId: string): Promise<IUser> {
    const user = await this._users.findById(userId);
    if (!user) throw new AppError(AUTH_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return user;
  }

  async updateProfile(userId: string, data: IUpdateProfileRequestDTO): Promise<IUser> {
    if (data.name === undefined && data.phone === undefined) {
      throw new AppError(USER_MESSAGES.NOTHING_TO_UPDATE, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    const user = await this.getProfile(userId);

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
    if (!updated) throw new AppError(AUTH_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return updated;
  }
}
