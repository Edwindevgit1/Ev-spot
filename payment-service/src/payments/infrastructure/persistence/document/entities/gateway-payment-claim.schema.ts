import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";

/** Which payment record a gateway payment id belongs to: one, for good. */
@Schema({ collection: "gateway_payment_claims", timestamps: { createdAt: true, updatedAt: false } })
export class GatewayPaymentClaimSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true })
  providerPaymentId: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  paymentId: Types.ObjectId;

  createdAt: Date;
}

export const GatewayPaymentClaimSchema = SchemaFactory.createForClass(GatewayPaymentClaimSchemaClass);
