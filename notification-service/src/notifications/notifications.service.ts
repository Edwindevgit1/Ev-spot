import { HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { NOTIFICATION_MESSAGES } from "../constants/messages";
import { LiveHub } from "../live/live-hub.service";
import { AppError } from "../utils/app-error";
import type { Notification } from "./domain/notification";
import type { CreateNotificationDto } from "./dto/create-notification.dto";
import { NotificationRepository } from "./infrastructure/persistence/notification.repository";

const LIST_LIMIT = 30;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly notificationRepository: NotificationRepository,
    /** The person's open live streams are told about each new notice. */
    private readonly liveHub: LiveHub,
  ) {}

  async list(userId: string): Promise<{ notifications: Notification[]; unreadCount: number }> {
    const [notifications, unreadCount] = await Promise.all([this.notificationRepository.listForUser(userId, LIST_LIMIT), this.notificationRepository.countUnread(userId)]);
    return { notifications, unreadCount };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    if (!(await this.notificationRepository.markRead(userId, notificationId))) {
      throw new AppError(NOTIFICATION_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
  }

  async markAllRead(userId: string): Promise<void> {
    await this.notificationRepository.markAllRead(userId);
  }

  /** True for a new notice, false for a repeat. */
  async store({ key, userId, title, body, createdAt }: CreateNotificationDto): Promise<boolean> {
    const created = await this.notificationRepository.createOnce({ key, userId, title, body, ...(createdAt ? { createdAt: new Date(createdAt) } : {}) });
    // A repeat was already announced when it was new.
    if (created) this.liveHub.publish(userId, { type: "notification", title, createdAt: createdAt ?? new Date().toISOString() });
    return created;
  }
}
