import type { Notification } from "../../domain/notification";

export type NewNotification = { key: string; userId: string; title: string; body: string; createdAt?: Date };

/** A person's notifications. Those older than a day are neither listed nor counted. */
export abstract class NotificationRepository {
  /** False when a notice with this key is already stored. */
  abstract createOnce(data: NewNotification): Promise<boolean>;

  /** Newest first. */
  abstract listForUser(userId: string, limit: number): Promise<Notification[]>;

  abstract countUnread(userId: string): Promise<number>;

  /** False when this person has no such notification. */
  abstract markRead(userId: string, notificationId: string): Promise<boolean>;

  abstract markAllRead(userId: string): Promise<void>;
}
