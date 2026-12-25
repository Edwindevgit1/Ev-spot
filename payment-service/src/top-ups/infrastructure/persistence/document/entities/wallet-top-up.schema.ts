import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { PAYMENT_MODES, type PaymentMode } from "../../../../../payments/domain/payment-mode";
import { TOP_UP_STATUSES, type TopUpStatus } from "../../../../domain/wallet-top-up";

@Schema({ collection: "wallet_top_ups", timestamps: true })
export class WalletTopUpSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  amountPaise: number;

  @Prop({ type: String, required: true })
  currency: string;

  @Prop({ type: String, enum: TOP_UP_STATUSES, required: true, default: "created" })
  status: TopUpStatus;

  @Prop({ type: String, required: true, unique: true })
  orderId: string;

  /** One Razorpay payment can never fill two orders. */
  @Prop({ type: String, unique: true, sparse: true })
  providerPaymentId?: string;

  @Prop({ type: String, enum: PAYMENT_MODES, required: true })
  mode: PaymentMode;

  @Prop({ type: Date })
  capturedAt?: Date;

  @Prop({ type: Date })
  creditedAt?: Date;

  @Prop({ type: Date })
  checkAt?: Date;

  @Prop({ type: Number, required: true, default: 0 })
  checks: number;

  createdAt: Date;
  updatedAt: Date;
}

export const WalletTopUpSchema = SchemaFactory.createForClass(WalletTopUpSchemaClass);
WalletTopUpSchema.index({ checkAt: 1 }, { sparse: true });
