import type { INotification } from "../../models/notification.model.js";

export interface INotificationRepository {
  create(userId: string, title: string, body: string): Promise<INotification>;
  /** Newest first. */
  listForUser(userId: string, limit: number): Promise<INotification[]>;
  countUnread(userId: string): Promise<number>;
  /** Only touches the user's own notification. Returns false when it is not theirs or does not exist. */
  markRead(userId: string, notificationId: string): Promise<boolean>;
  markAllRead(userId: string): Promise<void>;
}
