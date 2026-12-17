import type { Request, Response } from "express";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { USER_MESSAGES, WELCOME_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IUserProfileRepository } from "../interfaces/repository/IUserProfileRepository.js";
import type { INotificationService } from "../interfaces/service/INotificationService.js";

/** What the auth service tells this server about accounts. Guarded by the internal service key, not by a session. */
export class AccountEventsController {
  constructor(
    private _users: IUserProfileRepository,
    private _notifications: INotificationService,
  ) {}

  /** A new account: its first notification is a welcome. */
  created = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { userId } = req.body as { userId: string };
    const user = await this._users.findById(userId);
    if (!user) throw new AppError(USER_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const [title, body] = user.role === "owner" ? [WELCOME_MESSAGES.OWNER_TITLE, WELCOME_MESSAGES.OWNER_BODY] : [WELCOME_MESSAGES.DRIVER_TITLE, WELCOME_MESSAGES.DRIVER_BODY];
    await this._notifications.notify(userId, title, body);
    ResponseHelper.success(res, StatusCode.OK, USER_MESSAGES.WELCOMED);
  });
}
