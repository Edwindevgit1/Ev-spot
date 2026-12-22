import type { INotificationResponseDTO } from "@/dtos/notification.dto";
import type { INotification } from "@/models/notification/notification.model";

export const toNotificationDTO = (n: INotification): INotificationResponseDTO => ({
  id: n._id.toString(),
  title: n.title,
  body: n.body,
  read: !!n.readAt,
  createdAt: n.createdAt.toISOString(),
});
