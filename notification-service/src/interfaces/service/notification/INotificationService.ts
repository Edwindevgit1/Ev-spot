import type { ICreateNotificationRequestDTO } from "@/dtos/notification.dto";
import type { INotification } from "@/models/notification/notification.model";

export interface INotificationService {
  /** The newest notices (at most 30) and how many are unread. */
  list(userId: string): Promise<{ notifications: INotification[]; unreadCount: number }>;
  markRead(userId: string, notificationId: string): Promise<void>;
  markAllRead(userId: string): Promise<void>;
  /** Stores a notice from another service. True when it is new, false for a repeat. */
  store(data: ICreateNotificationRequestDTO): Promise<boolean>;
}
