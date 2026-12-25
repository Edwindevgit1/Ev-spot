import type { CollectionSpec } from "../../../../../database/collection";

/* Table `notification_outbox`. Written by NotificationsService; delivered notices are removed later (see purgeExpired). */
export const notificationOutboxEntity: CollectionSpec = {
  table: "notification_outbox",
  ids: ["userId"],
  dates: ["createdAt", "deliveredAt", "nextAttemptAt"],
  // The relay looks for what is not delivered yet and is due.
  indexes: [{ name: "notification_outbox_due", sql: "((doc ->> 'deliveredAt'), (doc ->> 'nextAttemptAt'))" }],
  required: ["userId", "title", "body"],
  defaults: () => ({ attempts: 0, nextAttemptAt: new Date() }),
  timestamps: "created",
};
