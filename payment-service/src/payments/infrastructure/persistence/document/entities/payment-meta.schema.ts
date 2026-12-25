import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { PAYMENT_META_SOURCES, type PaymentMetaSource } from "../../../../domain/payment-meta";

@Schema({ collection: "payment_meta", versionKey: false })
export class PaymentMetaSchemaClass {
  @Prop({ type: String })
  _id: string;

  @Prop({ type: String, enum: PAYMENT_META_SOURCES, required: true })
  source: PaymentMetaSource;

  @Prop({ type: Date, required: true })
  at: Date;
}

export const PaymentMetaSchema = SchemaFactory.createForClass(PaymentMetaSchemaClass);
