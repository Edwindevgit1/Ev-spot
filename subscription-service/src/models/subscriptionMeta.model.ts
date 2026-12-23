import mongoose, { Schema } from "mongoose";

/** The one note that says this database holds the platform's plans and subscriptions: brought over, or there were none to bring. */
export const READY_ID = "plans-ready";

export interface ISubscriptionMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}

const metaSchema = new Schema<ISubscriptionMeta>(
  { _id: { type: String }, source: { type: String, enum: ["import", "fresh"], required: true }, at: { type: Date, required: true } },
  { collection: "subscription_meta", versionKey: false },
);

export const SubscriptionMeta = (mongoose.models.SubscriptionMeta as mongoose.Model<ISubscriptionMeta> | undefined) ?? mongoose.model<ISubscriptionMeta>("SubscriptionMeta", metaSchema);
