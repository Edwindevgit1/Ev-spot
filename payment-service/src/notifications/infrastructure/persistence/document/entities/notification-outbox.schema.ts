import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { DELIVERED_KEEP_SECONDS } from "../../../../domain/notification-outbox";

@Schema({ collection: "notification_outbox", timestamps: { createdAt: true, updatedAt: false } })
export class NotificationOutboxSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  title: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 500 })
  body: string;

  @Prop({ type: Date })
  deliveredAt?: Date;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date, required: true, default: () => new Date() })
  nextAttemptAt: Date;

  createdAt: Date;
}

export const NotificationOutboxSchema = SchemaFactory.createForClass(NotificationOutboxSchemaClass);
// The relay looks for what is not delivered yet and is due.
NotificationOutboxSchema.index({ deliveredAt: 1, nextAttemptAt: 1 });
// MongoDB removes a delivered notice after a while.
NotificationOutboxSchema.index({ deliveredAt: 1 }, { expireAfterSeconds: DELIVERED_KEEP_SECONDS, partialFilterExpression: { deliveredAt: { $exists: true } } });
