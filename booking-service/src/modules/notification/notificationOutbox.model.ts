import { type Document, Schema, type Types } from "mongoose";
import { defineModel } from "../../shared/utils/defineModel";

/**
 * A notice for one person, waiting to be handed to the notification service (notification-service/), which stores and
 * shows notifications. It is saved here first, so a notice is never lost while that service is down: the transactional
 * outbox. Its _id is the key the notification service stores it under, so a retry never shows it twice.
 */
export interface INotificationOutbox extends Document {
  userId: Types.ObjectId;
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

/* Collection `notification_outbox`. Written by NotificationService, emptied by MongoDB once delivered. */
const outboxSchema = new Schema<INotificationOutbox>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    deliveredAt: { type: Date },
    attempts: { type: Number, required: true, default: 0 },
    nextAttemptAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "notification_outbox" },
);
// The relay looks for what is not delivered yet and is due.
outboxSchema.index({ deliveredAt: 1, nextAttemptAt: 1 });
outboxSchema.index({ deliveredAt: 1 }, { expireAfterSeconds: DELIVERED_KEEP_SECONDS, partialFilterExpression: { deliveredAt: { $exists: true } } });

export const NotificationOutbox = defineModel<INotificationOutbox>("NotificationOutbox", outboxSchema);
