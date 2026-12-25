import type { INotificationOutbox } from "../../../../domain/notification-outbox";
import type { NotificationOutboxSchemaClass } from "../entities/notification-outbox.schema";

export class NotificationOutboxMapper {
  static toDomain(this: void, raw: NotificationOutboxSchemaClass): INotificationOutbox {
    return {
      _id: raw._id,
      userId: raw.userId,
      title: raw.title,
      body: raw.body,
      createdAt: raw.createdAt,
      deliveredAt: raw.deliveredAt,
      attempts: raw.attempts,
      nextAttemptAt: raw.nextAttemptAt,
    };
  }
}
