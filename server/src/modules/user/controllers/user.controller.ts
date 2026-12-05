import type { Request, Response } from "express";
import { USER_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IAuthResponseDTO } from "../../auth/dtos/auth.dto.js";
import { toUserResponseDTO } from "../../auth/mappers/user.mapper.js";
import type { IUpdateProfileRequestDTO } from "../dtos/user.dto.js";
import type { IUserService } from "../interfaces/service/IUserService.js";

/** HTTP only. Every route sits behind authenticate, so req.user is always set. */
export class UserController {
  constructor(private _userService: IUserService) {}

  getProfile = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._userService.getProfile(req.user!.userId);
    ResponseHelper.success<IAuthResponseDTO>(res, StatusCode.OK, USER_MESSAGES.PROFILE_FETCHED, { user: toUserResponseDTO(user) });
  });

  updateProfile = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const user = await this._userService.updateProfile(req.user!.userId, req.body as IUpdateProfileRequestDTO);
    ResponseHelper.success<IAuthResponseDTO>(res, StatusCode.OK, USER_MESSAGES.PROFILE_UPDATED, { user: toUserResponseDTO(user) });
  });
}
