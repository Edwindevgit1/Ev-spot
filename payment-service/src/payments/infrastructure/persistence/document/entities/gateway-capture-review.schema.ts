import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { CAPTURE_REVIEW_REASONS, type CaptureReviewReason } from "../../../../domain/gateway-capture-review";

@Schema({ collection: "gateway_capture_reviews", timestamps: { createdAt: true, updatedAt: false } })
export class GatewayCaptureReviewSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, default: "" })
  orderId: string;

  @Prop({ type: String, default: "" })
  providerPaymentId: string;

  @Prop({ type: String, enum: CAPTURE_REVIEW_REASONS, required: true })
  reason: CaptureReviewReason;

  @Prop({ type: MongooseSchema.Types.ObjectId })
  paymentId?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId })
  ownerId?: Types.ObjectId;

  @Prop({ type: Number })
  amountPaise?: number;

  @Prop({ type: String })
  currency?: string;

  createdAt: Date;
}

export const GatewayCaptureReviewSchema = SchemaFactory.createForClass(GatewayCaptureReviewSchemaClass);
GatewayCaptureReviewSchema.index({ orderId: 1, providerPaymentId: 1, reason: 1 }, { unique: true });
