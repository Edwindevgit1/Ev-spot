import mongoose, { type Document, Schema, type Types } from "mongoose";

export interface INotification extends Document {
  userId: Types.ObjectId;
  title: string;
  body: string;
  /** Set when the user has seen it. Absent means unread. */
  readAt?: Date;
  createdAt: Date;
}

/* Collection `user_notifications`. Owned by the user module. */
const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    readAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "user_notifications" },
);
notificationSchema.index({ userId: 1, createdAt: -1 });
/** Notifications are removed 24 hours after they are created, whether read or not. MongoDB sweeps them about once a minute. */
export const NOTIFICATION_TTL_SECONDS = 24 * 60 * 60;
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });

export const Notification = mongoose.model<INotification>("Notification", notificationSchema);
