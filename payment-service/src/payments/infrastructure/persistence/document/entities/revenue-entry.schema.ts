import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { PAYMENT_MODES, type PaymentMode } from "../../../../domain/payment-mode";
import { PLAN_MODELS, type PlanModel } from "../../../../domain/plan-model";
import { PAYMENT_KINDS, type PaymentKind } from "../../../../domain/subscription-payment";

@Schema({ collection: "revenue_entries", timestamps: true })
export class RevenueEntrySchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, unique: true })
  paymentId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  ownerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  subscriptionId: Types.ObjectId;

  @Prop({ type: String, enum: PAYMENT_KINDS, required: true })
  kind: PaymentKind;

  @Prop({ type: String, enum: PLAN_MODELS, required: true })
  planType: PlanModel;

  @Prop({ type: Number, required: true, min: 1 })
  amountPaise: number;

  @Prop({ type: String, enum: PAYMENT_MODES })
  mode?: PaymentMode;

  @Prop({ type: Date })
  recoveredAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const RevenueEntrySchema = SchemaFactory.createForClass(RevenueEntrySchemaClass);
RevenueEntrySchema.index({ createdAt: -1 });
