import type { Types } from "mongoose";
import type { INotificationOutbox } from "../../domain/notification-outbox";

export abstract class NotificationOutboxRepository {
  abstract create(userId: string, title: string, body: string): Promise<INotificationOutbox>;

  /** Not delivered yet, and due, longest waiting first. */
  abstract due(now: Date, limit: number): Promise<INotificationOutbox[]>;

  abstract delivered(id: Types.ObjectId): Promise<void>;

  abstract failed(id: Types.ObjectId, nextAttemptAt: Date): Promise<void>;
}
