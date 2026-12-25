import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import { COMMISSION_SETTLEMENTS, COMMISSION_STATUSES, type CommissionSettlement, type CommissionStatus, SESSION_KINDS, type SessionKind } from "../../../../domain/commission-transaction";
import { PAYMENT_MODES, type PaymentMode } from "../../../../domain/payment-mode";

@Schema({ _id: false })
class CommissionAdjustmentSchemaClass {
  @Prop({ type: Number })
  refundedPaise: number;

  @Prop({ type: Number })
  commissionReversedPaise: number;

  @Prop({ type: Date })
  at: Date;
}

@Schema({ collection: "commission_transactions", timestamps: true })
export class CommissionTransactionSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  ownerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  subscriptionId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, unique: true })
  bookingId: Types.ObjectId;

  @Prop({ type: String, enum: SESSION_KINDS })
  sessionKind?: SessionKind;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  stationId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  driverId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  grossPaise: number;

  @Prop({ type: Number, required: true })
  commissionPercent: number;

  @Prop({ type: Number, required: true, min: 0 })
  originalCommissionPaise: number;

  @Prop({ type: Number, required: true, min: 0 })
  commissionPaise: number;

  @Prop({ type: Number, required: true, min: 0 })
  ownerNetPaise: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  refundedPaise: number;

  @Prop({ type: String, enum: COMMISSION_STATUSES, required: true, default: "accrued" })
  status: CommissionStatus;

  @Prop({ type: String, enum: COMMISSION_SETTLEMENTS, required: true, default: "pending_owner_credit" })
  settlement: CommissionSettlement;

  @Prop({ type: String })
  ownerWalletTransactionId?: string;

  @Prop({ type: String, enum: PAYMENT_MODES })
  mode?: PaymentMode;

  @Prop({ type: [SchemaFactory.createForClass(CommissionAdjustmentSchemaClass)], default: [] })
  adjustments: CommissionAdjustmentSchemaClass[];

  createdAt: Date;
  updatedAt: Date;
}

export const CommissionTransactionSchema = SchemaFactory.createForClass(CommissionTransactionSchemaClass);
CommissionTransactionSchema.index({ createdAt: -1 });
