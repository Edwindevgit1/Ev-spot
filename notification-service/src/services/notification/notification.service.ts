import { ERROR_CODES } from "@/constants/errorCodes";
import { NOTIFICATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICreateNotificationRequestDTO } from "@/dtos/notification.dto";
import { AppError } from "@/errors/AppError";
import type { INotificationRepository } from "@/interfaces/repository/INotificationRepository";
import type { INotificationService } from "@/interfaces/service/notification/INotificationService";
import type { INotification } from "@/models/notification/notification.model";
import type { LiveHub } from "@/services/live/liveHub";

const LIST_LIMIT = 30;

export class NotificationService implements INotificationService {
  constructor(
    private _notifications: INotificationRepository,
    /** The person's open live streams are told about each new notice. */
    private _live?: LiveHub,
  ) {}

  async list(userId: string): Promise<{ notifications: INotification[]; unreadCount: number }> {
    const [notifications, unreadCount] = await Promise.all([this._notifications.listForUser(userId, LIST_LIMIT), this._notifications.countUnread(userId)]);
    return { notifications, unreadCount };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    if (!(await this._notifications.markRead(userId, notificationId))) {
      throw new AppError(NOTIFICATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
  }

  async markAllRead(userId: string): Promise<void> {
    await this._notifications.markAllRead(userId);
  }

  async store(data: ICreateNotificationRequestDTO): Promise<boolean> {
    const { key, userId, title, body, createdAt } = data;
    const created = await this._notifications.createOnce({ key, userId, title, body, ...(createdAt ? { createdAt: new Date(createdAt) } : {}) });
    // A repeat was already announced when it was new.
    if (created) this._live?.publish(userId, { type: "notification", title, createdAt: createdAt ?? new Date().toISOString() });
    return created;
  }
}
