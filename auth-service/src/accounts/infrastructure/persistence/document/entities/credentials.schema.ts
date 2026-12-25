import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import type { HydratedDocument, Types } from "mongoose";

export type CredentialsSchemaDocument = HydratedDocument<CredentialsSchemaClass>;

/** The _id is the account's id in the user service. Only this service's repositories touch the collection. */
@Schema({ collection: "auth_credentials", timestamps: true })
export class CredentialsSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  email: string;

  /** Left out of queries unless asked for. Google-only accounts have no password. Everything else still needs one. */
  @Prop({
    type: String,
    select: false,
    required: function (this: CredentialsSchemaClass) {
      return !this.googleId;
    },
  })
  passwordHash?: string;

  @Prop({ type: String, unique: true, sparse: true })
  googleId?: string;

  @Prop({ type: Boolean, required: true, default: false })
  emailVerified: boolean;

  createdAt: Date;
  updatedAt: Date;
}

export const CredentialsSchema = SchemaFactory.createForClass(CredentialsSchemaClass);
