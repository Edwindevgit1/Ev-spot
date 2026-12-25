import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { type HydratedDocument, Schema as MongooseSchema, type Types } from "mongoose";
import { NOTIFICATION_TTL_SECONDS } from "../../../../domain/notification";

export type NotificationSchemaDocument = HydratedDocument<NotificationSchemaClass>;

@Schema({ collection: "notifications", timestamps: { createdAt: true, updatedAt: false } })
export class NotificationSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  title: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 500 })
  body: string;

  @Prop({ type: String, maxlength: 64 })
  key?: string;

  @Prop({ type: Date })
  readAt?: Date;

  createdAt: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(NotificationSchemaClass);

NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });
