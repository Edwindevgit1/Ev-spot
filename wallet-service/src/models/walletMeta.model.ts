import mongoose, { Schema } from "mongoose";

/** The one note that says this database holds the platform's wallets: brought over, or there were none to bring. */
export const READY_ID = "wallets-ready";

export interface IWalletMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}

const metaSchema = new Schema<IWalletMeta>(
  { _id: { type: String }, source: { type: String, enum: ["import", "fresh"], required: true }, at: { type: Date, required: true } },
  { collection: "wallet_meta", versionKey: false },
);

export const WalletMeta = (mongoose.models.WalletMeta as mongoose.Model<IWalletMeta> | undefined) ?? mongoose.model<IWalletMeta>("WalletMeta", metaSchema);
