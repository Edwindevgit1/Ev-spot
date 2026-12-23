import type { ObjectId } from "bson";
import { Collection, type IRecord } from "../../shared/db/documents";

/**
 * A notice for one person, waiting to be handed to the notification service (notification-service/), which stores and
 * shows notifications. It is saved here first, so a notice is never lost while that service is down: the transactional
 * outbox. Its _id is the key the notification service stores it under, so a retry never shows it twice.
 */
export interface INotificationOutbox extends IRecord {
  userId: ObjectId;
  title: string;
  body: string;
  createdAt: Date;
  /** Set once the notification service has it. */
  deliveredAt?: Date;
  attempts: number;
  /** When to try again after a failure. */
  nextAttemptAt: Date;
}

/** Delivered notices are kept this long, then removed. A notice not yet delivered is kept until it is. */
export const DELIVERED_KEEP_SECONDS = 24 * 60 * 60;

/* Table `notification_outbox`. Written by NotificationService; delivered notices are removed later (see purgeExpired). */
export const NotificationOutbox = new Collection<INotificationOutbox>({
  table: "notification_outbox",
  ids: ["userId"],
  dates: ["createdAt", "deliveredAt", "nextAttemptAt"],
  // The relay looks for what is not delivered yet and is due.
  indexes: [{ name: "notification_outbox_due", sql: "((doc ->> 'deliveredAt'), (doc ->> 'nextAttemptAt'))" }],
  required: ["userId", "title", "body"],
  defaults: () => ({ attempts: 0, nextAttemptAt: new Date() }),
  timestamps: "created",
});
