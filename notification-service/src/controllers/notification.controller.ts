import type { NextResponse } from "next/server";
import { NOTIFICATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { INotificationListResponseDTO } from "@/dtos/notification.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { INotificationService } from "@/interfaces/service/notification/INotificationService";
import { toNotificationDTO } from "@/mappers/notification.mapper";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** HTTP only. Every route sits behind authenticate, so req.user is always set. */
export class NotificationController {
  constructor(private _notifications: INotificationService) {}

  list = async (req: IHttpRequest): Promise<NextResponse> => {
    const { notifications, unreadCount } = await this._notifications.list(req.user!.userId);
    return ResponseHelper.success<INotificationListResponseDTO>(StatusCode.OK, NOTIFICATION_MESSAGES.FETCHED, { notifications: notifications.map(toNotificationDTO), unreadCount });
  };

  markRead = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._notifications.markRead(req.user!.userId, req.params.id!);
    return ResponseHelper.success(StatusCode.OK, NOTIFICATION_MESSAGES.READ);
  };

  markAllRead = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._notifications.markAllRead(req.user!.userId);
    return ResponseHelper.success(StatusCode.OK, NOTIFICATION_MESSAGES.ALL_READ);
  };
}
