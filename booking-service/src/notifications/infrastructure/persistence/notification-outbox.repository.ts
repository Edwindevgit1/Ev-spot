import type { ObjectId } from "bson";
import type { INotificationOutbox } from "../../domain/notification-outbox";

export abstract class NotificationOutboxRepository {
  abstract create(userId: string, title: string, body: string): Promise<INotificationOutbox>;

  /** Not delivered yet, and due, longest waiting first. */
  abstract due(now: Date, limit: number): Promise<INotificationOutbox[]>;

  abstract delivered(id: ObjectId): Promise<void>;

  abstract failed(id: ObjectId, nextAttemptAt: Date): Promise<void>;

  /** Delivered notices are kept for a while, then removed. One not yet delivered is kept until it is. */
  abstract prune(now: Date): Promise<void>;
}
