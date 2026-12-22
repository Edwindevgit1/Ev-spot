import type { INotification } from "@/models/notification/notification.model";

export interface INotificationRepository {
  /** Stores the notice once per key: a repeat returns false and changes nothing. */
  createOnce(data: { key: string; userId: string; title: string; body: string; createdAt?: Date }): Promise<boolean>;
  listForUser(userId: string, limit: number): Promise<INotification[]>;
  countUnread(userId: string): Promise<number>;
  /** False when it is not this person's, or does not exist. */
  markRead(userId: string, notificationId: string): Promise<boolean>;
  markAllRead(userId: string): Promise<void>;
}
