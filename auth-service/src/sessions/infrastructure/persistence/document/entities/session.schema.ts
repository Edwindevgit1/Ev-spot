import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";

@Schema({ collection: "auth_sessions", timestamps: { createdAt: true, updatedAt: false } })
export class SessionSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true })
  tokenHash: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Date })
  revokedAt?: Date;

  @Prop({ type: String, maxlength: 300 })
  userAgent?: string;

  createdAt: Date;
}

export const SessionSchema = SchemaFactory.createForClass(SessionSchemaClass);

// MongoDB removes expired sessions on its own.
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
