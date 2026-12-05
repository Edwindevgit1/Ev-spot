import type { Request, Response } from "express";
import { USER_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { INotificationListResponseDTO } from "../dtos/notification.dto.js";
import type { INotificationService } from "../interfaces/service/INotificationService.js";
import { toNotificationDTO } from "../mappers/notification.mapper.js";

/** HTTP only. Every route sits behind authenticate. */
export class NotificationController {
  constructor(private _notifications: INotificationService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { notifications, unreadCount } = await this._notifications.list(req.user!.userId);
    ResponseHelper.success<INotificationListResponseDTO>(res, StatusCode.OK, USER_MESSAGES.NOTIFICATIONS_FETCHED, {
      notifications: notifications.map(toNotificationDTO),
      unreadCount,
    });
  });

  markRead = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._notifications.markRead(req.user!.userId, String(req.params.id));
    ResponseHelper.success(res, StatusCode.OK, USER_MESSAGES.NOTIFICATION_READ);
  });

  markAllRead = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._notifications.markAllRead(req.user!.userId);
    ResponseHelper.success(res, StatusCode.OK, USER_MESSAGES.NOTIFICATIONS_ALL_READ);
  });
}
