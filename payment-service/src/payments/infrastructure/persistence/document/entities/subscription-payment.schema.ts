import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { PAYMENT_MODES, type PaymentMode } from "../../../../domain/payment-mode";
import { PAYMENT_KINDS, type PaymentKind, SUBSCRIPTION_PAYMENT_STATUSES, type SubscriptionPaymentStatus } from "../../../../domain/subscription-payment";

@Schema({ _id: false })
class ExtraCaptureSchemaClass {
  @Prop({ type: String })
  providerPaymentId: string;

  @Prop({ type: Date })
  capturedAt: Date;

  @Prop({ type: Date })
  returnedAt?: Date;
}

/** Only this service's repositories touch the collection. What the fields mean is said in the domain. */
@Schema({ collection: "subscription_payments", timestamps: true })
export class SubscriptionPaymentSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  ownerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  subscriptionId: Types.ObjectId;

  @Prop({ type: String, enum: PAYMENT_KINDS, required: true })
  kind: PaymentKind;

  @Prop({ type: Number, required: true, min: 1 })
  amountPaise: number;

  @Prop({ type: String, enum: SUBSCRIPTION_PAYMENT_STATUSES, required: true, default: "created" })
  status: SubscriptionPaymentStatus;

  @Prop({ type: String, required: true })
  provider: string;

  @Prop({ type: String, required: true, unique: true })
  providerOrderId: string;

  /** The same gateway payment can never buy two months. */
  @Prop({ type: String, unique: true, sparse: true })
  providerPaymentId?: string;

  @Prop({ type: String })
  failureReason?: string;

  /** No default: an older record must go on saying nothing. */
  @Prop({ type: String, enum: PAYMENT_MODES })
  mode?: PaymentMode;

  @Prop({ type: String })
  currency?: string;

  @Prop({ type: String })
  period?: string;

  @Prop({ type: Date })
  capturedAt?: Date;

  @Prop({ type: Date })
  returnedAt?: Date;

  @Prop({ type: Date })
  recoveryTriedAt?: Date;

  @Prop({ type: [SchemaFactory.createForClass(ExtraCaptureSchemaClass)], default: undefined })
  extraCaptures?: ExtraCaptureSchemaClass[];

  @Prop({ type: Date })
  paidAt?: Date;

  @Prop({ type: Date })
  periodStart?: Date;

  @Prop({ type: Date })
  periodEnd?: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const SubscriptionPaymentSchema = SchemaFactory.createForClass(SubscriptionPaymentSchemaClass);
SubscriptionPaymentSchema.index({ createdAt: -1 });
