import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import type { HydratedDocument, Types } from "mongoose";
import { type Role, ROLES } from "../../../../../roles/roles.enum";
import { type Noticed, OWNER_STATUSES, type OwnerStatus } from "../../../../domain/user";

export type UserSchemaDocument = HydratedDocument<UserSchemaClass>;

@Schema({ _id: false })
class NoticedSchemaClass implements Noticed {
  @Prop({ type: String, enum: ROLES })
  role: Role;

  @Prop({ type: String })
  ownerStatus?: OwnerStatus;

  @Prop({ type: Boolean })
  blocked: boolean;
}

/** An account in user_db. Only this service's repositories touch it. */
@Schema({ collection: "users", timestamps: true })
export class UserSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 80 })
  name: string;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, trim: true, maxlength: 16 })
  phone?: string;

  @Prop({ type: String, enum: ROLES, required: true, default: "user" })
  role: Role;

  @Prop({ type: String, enum: OWNER_STATUSES })
  ownerStatus?: OwnerStatus;

  @Prop({ type: Boolean, default: false })
  blocked?: boolean;

  @Prop({ type: Boolean, default: false })
  superAdmin?: boolean;

  @Prop({ type: Boolean, required: true, default: true })
  emailVerified: boolean;

  @Prop({ type: Number, required: true, default: 1 })
  syncVersion: number;

  /** The version the person was last told of. While the two differ, it is sent again. */
  @Prop({ type: Number, required: true, default: 0 })
  syncedVersion: number;

  @Prop({ type: SchemaFactory.createForClass(NoticedSchemaClass) })
  noticed?: Noticed | null;

  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = SchemaFactory.createForClass(UserSchemaClass);

// The timer looks for accounts whose owner has not been told yet.
UserSchema.index({ syncVersion: 1, syncedVersion: 1 });
