import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

/** How one account signs in. The _id is the account's id in the user service. */
export interface ICredentials extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  /** Lowercase. Copied from the account when it is created, to find the credentials at login. */
  email: string;
  /** bcrypt hash. Excluded from queries unless asked for. Absent for Google-only accounts. */
  passwordHash?: string;
  googleId?: string;
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `auth_credentials` in auth_db. Only this service's repositories touch it. */
const credentialsSchema = new Schema<ICredentials>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Google-only accounts have no password. Everything else still needs one.
    passwordHash: {
      type: String,
      select: false,
      required: function (this: ICredentials) {
        return !this.googleId;
      },
    },
    googleId: { type: String, unique: true, sparse: true },
    emailVerified: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, collection: "auth_credentials" },
);

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const Credentials: Model<ICredentials> = (mongoose.models.Credentials as Model<ICredentials> | undefined) ?? mongoose.model<ICredentials>("Credentials", credentialsSchema);
