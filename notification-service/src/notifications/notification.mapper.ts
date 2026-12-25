import type { Notification } from "./domain/notification";
import type { NotificationDto } from "./dto/notification.dto";

export const toNotificationDto = (n: Notification): NotificationDto => ({
  id: n.id,
  title: n.title,
  body: n.body,
  read: !!n.readAt,
  createdAt: n.createdAt.toISOString(),
});
