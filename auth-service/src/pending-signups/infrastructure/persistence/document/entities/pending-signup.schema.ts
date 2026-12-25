import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import type { Types } from "mongoose";
import type { EmailedCode, PendingSignup } from "../../../../domain/pending-signup";

@Schema({ _id: false })
class EmailedCodeSchemaClass implements EmailedCode {
  @Prop({ type: String, required: true })
  codeHash: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date, required: true })
  sentAt: Date;
}

/** A row becomes an account only after its code is verified. */
@Schema({ collection: "auth_pending_signups", timestamps: true })
export class PendingSignupSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 80 })
  name: string;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, trim: true, maxlength: 16 })
  phone?: string;

  @Prop({
    type: String,
    required: function (this: PendingSignupSchemaClass) {
      return !this.googleId;
    },
  })
  passwordHash?: string;

  @Prop({ type: String })
  googleId?: string;

  @Prop({ type: String, enum: ["user", "owner"], required: true })
  role: PendingSignup["role"];

  @Prop({ type: SchemaFactory.createForClass(EmailedCodeSchemaClass), required: true })
  otp: EmailedCode;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const PendingSignupSchema = SchemaFactory.createForClass(PendingSignupSchemaClass);

// MongoDB purges abandoned sign-ups on its own.
PendingSignupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
