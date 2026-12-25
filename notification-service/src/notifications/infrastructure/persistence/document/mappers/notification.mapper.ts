import { Notification } from "../../../../domain/notification";
import type { NotificationSchemaClass } from "../entities/notification.schema";

export class NotificationMapper {
  static toDomain(raw: NotificationSchemaClass): Notification {
    const notification = new Notification();
    notification.id = raw._id.toString();
    notification.userId = raw.userId.toString();
    notification.title = raw.title;
    notification.body = raw.body;
    notification.key = raw.key;
    notification.readAt = raw.readAt;
    notification.createdAt = raw.createdAt;
    return notification;
  }
}
