import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { type HydratedDocument, Schema as MongooseSchema, type Types } from "mongoose";
import { SESSION_KINDS, type SessionKind } from "../../../../domain/conversation";

export type ConversationSchemaDocument = HydratedDocument<ConversationSchemaClass>;

@Schema({ _id: false })
export class LastMessageSchemaClass {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  messageId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  senderId: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: 140 })
  text: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;
}

@Schema({ collection: "conversations", timestamps: true })
export class ConversationSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, enum: SESSION_KINDS, required: true })
  kind: SessionKind;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  sessionId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  driverId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  ownerId: Types.ObjectId;

  @Prop({ type: String, required: true })
  driverName: string;

  @Prop({ type: String, required: true })
  stationName: string;

  @Prop({ type: SchemaFactory.createForClass(LastMessageSchemaClass) })
  lastMessage?: LastMessageSchemaClass;

  createdAt: Date;
  updatedAt: Date;
}

export const ConversationSchema = SchemaFactory.createForClass(ConversationSchemaClass);

// One conversation per booking or walk-in, whoever opens it first.
ConversationSchema.index({ kind: 1, sessionId: 1 }, { unique: true });
ConversationSchema.index({ driverId: 1, "lastMessage.createdAt": -1 });
ConversationSchema.index({ ownerId: 1, "lastMessage.createdAt": -1 });
