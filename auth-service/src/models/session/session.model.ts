import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

export interface ISession extends Document {
  userId: Types.ObjectId;
  /** SHA-256 of the refresh token. The token itself is never stored. */
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date;
  userAgent?: string;
  createdAt: Date;
}

/** Collection `auth_sessions`, owned by the auth feature. */
const sessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    userAgent: { type: String, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "auth_sessions" },
);
// MongoDB removes expired sessions on its own.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const Session: Model<ISession> = (mongoose.models.Session as Model<ISession> | undefined) ?? mongoose.model<ISession>("Session", sessionSchema);
