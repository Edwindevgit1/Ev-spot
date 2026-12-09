import mongoose, { type Document, Schema, type Types } from "mongoose";

/** topup, booking and refund are the driver's. earning is money an owner is paid for a booking. subscription is an owner paying a plan. */
export const WALLET_TXN_TYPES = ["topup", "booking", "refund", "earning", "subscription"] as const;
export type WalletTxnType = (typeof WALLET_TXN_TYPES)[number];

/** One wallet per driver. The balance is in paise (1/100 rupee). */
export interface IWallet extends Document {
  userId: Types.ObjectId;
  balancePaise: number;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `wallets`. Owned by the wallet module. */
const walletSchema = new Schema<IWallet>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    balancePaise: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true, collection: "wallets" },
);
export const Wallet = mongoose.model<IWallet>("Wallet", walletSchema);

/** One line of the wallet history. Amounts are positive; `direction` says which way the money went. */
export interface IWalletTransaction extends Document {
  userId: Types.ObjectId;
  type: WalletTxnType;
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  bookingId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `wallet_transactions`. */
const transactionSchema = new Schema<IWalletTransaction>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: WALLET_TXN_TYPES, required: true },
    direction: { type: String, enum: ["credit", "debit"], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    balanceAfterPaise: { type: Number, required: true },
    note: { type: String, required: true, maxlength: 120 },
    bookingId: { type: Schema.Types.ObjectId, ref: "Booking" },
  },
  { timestamps: true, collection: "wallet_transactions" },
);
transactionSchema.index({ userId: 1, createdAt: -1 });
export const WalletTransaction = mongoose.model<IWalletTransaction>("WalletTransaction", transactionSchema);
