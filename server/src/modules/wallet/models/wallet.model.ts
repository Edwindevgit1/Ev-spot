import mongoose, { type Document, Schema, type Types } from "mongoose";

/** topup, booking and refund are the driver's. earning is money an owner is paid for a booking. subscription is an owner paying a plan. */
export const WALLET_TXN_TYPES = ["topup", "booking", "refund", "earning", "subscription"] as const;
export type WalletTxnType = (typeof WALLET_TXN_TYPES)[number];

export interface IRequestHold {
  key: string;
  gen: number;
  state: "held" | "released" | "settled";
  /** How many times the fee was given back and taken again under this key. Its history lines are numbered by it. */
  cycle?: number;
}

/** One wallet per driver. The balance is in paise (1/100 rupee). */
export interface IWallet extends Document {
  userId: Types.ObjectId;
  balancePaise: number;
  /**
   * The state of the booking fee for each idempotency key, written in the same atomic update that moves the money, with the
   * generation of the request that wrote it. A worker whose generation is older than the one recorded here is stale and is
   * refused. held: the fee is taken and no booking is settled yet. released: it was given back. settled: the booking is
   * saved and holds it. Entries are kept (the oldest beyond 200 are dropped, but never a held one, nor a released one until its refund line is in the history) so a stale worker cannot find the key "unused" and a refund is never forgotten.
   */
  requestHolds?: IRequestHold[];
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `wallets`. Owned by the wallet module. */
const walletSchema = new Schema<IWallet>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    balancePaise: { type: Number, required: true, default: 0, min: 0 },
    requestHolds: {
      type: [
        new Schema<IRequestHold>(
          {
            key: { type: String, required: true },
            gen: { type: Number, required: true },
            state: { type: String, enum: ["held", "released", "settled"], required: true },
            cycle: { type: Number, default: 0 },
          },
          { _id: false },
        ),
      ],
      select: false,
    },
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
  /** The booking request's idempotency key, on the lines it caused: written once, however often the request is retried. */
  requestKey?: string;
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
    requestKey: { type: String, maxlength: 64 },
  },
  { timestamps: true, collection: "wallet_transactions" },
);
transactionSchema.index({ userId: 1, createdAt: -1 });
// One debit line and one refund line per driver and booking request. Lines without a key are left out.
transactionSchema.index({ userId: 1, type: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: "string" } } });
export const WalletTransaction = mongoose.model<IWalletTransaction>("WalletTransaction", transactionSchema);
