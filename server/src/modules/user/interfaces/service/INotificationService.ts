import type { INotification } from "../../models/notification.model.js";

export interface INotificationService {
  list(userId: string): Promise<{ notifications: INotification[]; unreadCount: number }>;
  markRead(userId: string, notificationId: string): Promise<void>;
  markAllRead(userId: string): Promise<void>;
  /** Other modules call this to tell a user something. Never throws: a failed notification must not fail the action behind it. */
  notify(userId: string, title: string, body: string): Promise<void>;
}
