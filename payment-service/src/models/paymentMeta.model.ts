import mongoose, { Schema } from "mongoose";

/** The one note that says this database holds the platform's plans and plan payments: brought over, or there were none to bring. */
export const READY_ID = "payments-ready";

export interface IPaymentMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}

const metaSchema = new Schema<IPaymentMeta>(
  { _id: { type: String }, source: { type: String, enum: ["import", "fresh"], required: true }, at: { type: Date, required: true } },
  { collection: "payment_meta", versionKey: false },
);

export const PaymentMeta = (mongoose.models.PaymentMeta as mongoose.Model<IPaymentMeta> | undefined) ?? mongoose.model<IPaymentMeta>("PaymentMeta", metaSchema);
