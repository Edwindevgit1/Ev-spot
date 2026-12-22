import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

export interface INotification extends Document {
  userId: Types.ObjectId;
  title: string;
  body: string;
  /**
   * The sender's id for this notice. A notice sent twice (a retry after a lost answer) has the same key, so it is stored
   * once. Absent on none in practice; optional so a sender without one can still be served.
   */
  key?: string;
  /** Set when the person has seen it. Absent means unread. */
  readAt?: Date;
  createdAt: Date;
}

/** Notifications are removed 24 hours after they are created, whether read or not. MongoDB sweeps them about once a minute. */
export const NOTIFICATION_TTL_SECONDS = 24 * 60 * 60;

/* Collection `notifications` in notification_db. Only this service's repositories touch it. */
const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    key: { type: String, maxlength: 64 },
    readAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "notifications" },
);
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const Notification: Model<INotification> = (mongoose.models.Notification as Model<INotification> | undefined) ?? mongoose.model<INotification>("Notification", notificationSchema);
