import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import type { Types } from "mongoose";

@Schema({ collection: "auth_password_resets", timestamps: true })
export class PasswordResetSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, required: true })
  codeHash: string;

  @Prop({ type: Date, required: true })
  otpExpiresAt: Date;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date, required: true })
  sentAt: Date;

  @Prop({ type: String })
  resetTokenHash?: string;

  @Prop({ type: Date })
  resetTokenExpiresAt?: Date;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordResetSchemaClass);

// Purged by MongoDB after `expiresAt`.
PasswordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
