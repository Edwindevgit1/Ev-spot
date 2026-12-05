import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { USER_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { Logger } from "../../../shared/utils/logger.js";
import type { INotificationRepository } from "../interfaces/repository/INotificationRepository.js";
import type { INotificationService } from "../interfaces/service/INotificationService.js";
import type { INotification } from "../models/notification.model.js";

const LIST_LIMIT = 30;

export class NotificationService implements INotificationService {
  constructor(private _notifications: INotificationRepository) {}

  async list(userId: string): Promise<{ notifications: INotification[]; unreadCount: number }> {
    const [notifications, unreadCount] = await Promise.all([this._notifications.listForUser(userId, LIST_LIMIT), this._notifications.countUnread(userId)]);
    return { notifications, unreadCount };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    if (!(await this._notifications.markRead(userId, notificationId))) {
      throw new AppError(USER_MESSAGES.NOTIFICATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
  }

  async markAllRead(userId: string): Promise<void> {
    await this._notifications.markAllRead(userId);
  }

  async notify(userId: string, title: string, body: string): Promise<void> {
    try {
      await this._notifications.create(userId, title, body);
    } catch (err) {
      Logger.error("Could not save a notification", err);
    }
  }
}
