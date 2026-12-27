import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";
import {
  CHANGE_DECISIONS,
  type ChangeDecisionKind,
  CONNECTOR_TYPES,
  type ConnectorType,
  MAX_TARIFF_PAISE_PER_KWH,
  MIN_TARIFF_PAISE_PER_KWH,
  OWNER_STATUSES,
  type OwnerStatus,
  PROVIDER_TYPES,
  type ProviderType,
  REVIEW_DECISIONS,
  REVIEW_STATUSES,
  type ReviewDecision,
  type ReviewStatus,
  STATION_STATUSES,
  type StationStatus,
} from "../../../../domain/station";

@Schema({ _id: false })
class ConnectorSchemaClass {
  @Prop({ type: String, enum: CONNECTOR_TYPES, required: true })
  type: ConnectorType;

  @Prop({ type: Number, min: 0, max: 500 })
  powerKw?: number;
}

@Schema({ _id: false })
class ReviewEntrySchemaClass {
  @Prop({ type: String, enum: REVIEW_DECISIONS, required: true })
  decision: ReviewDecision;

  @Prop({ type: String, default: "", maxlength: 500 })
  note: string;

  @Prop({ type: Date, required: true })
  reviewedAt: Date;

  @Prop({ type: Boolean })
  change?: boolean;
}

/** Only the fields that differ are stored, so none of them has a default. */
@Schema({ _id: false })
class PendingChangeSchemaClass {
  @Prop({ type: String, trim: true, maxlength: 80 })
  name?: string;

  @Prop({ type: String, trim: true, maxlength: 200 })
  address?: string;

  @Prop({ type: Number, min: -90, max: 90 })
  latitude?: number;

  @Prop({ type: Number, min: -180, max: 180 })
  longitude?: number;

  @Prop({ type: [SchemaFactory.createForClass(ConnectorSchemaClass)], default: undefined })
  connectors?: ConnectorSchemaClass[];

  @Prop({ type: String, enum: PROVIDER_TYPES })
  providerType?: ProviderType;

  @Prop({ type: Date, required: true })
  submittedAt: Date;
}

@Schema({ _id: false })
class ChangeDecisionSchemaClass {
  @Prop({ type: String, enum: CHANGE_DECISIONS, required: true })
  decision: ChangeDecisionKind;

  @Prop({ type: String, default: "", maxlength: 500 })
  note: string;

  @Prop({ type: Date, required: true })
  decidedAt: Date;
}

@Schema({ _id: false })
class NoticedSchemaClass {
  @Prop({ type: Boolean, required: true })
  blocked: boolean;

  @Prop({ type: Date })
  reviewedAt?: Date;

  @Prop({ type: Date })
  changeDecidedAt?: Date;
}

/** Only this service's repositories touch the collection. What the fields mean is said in the domain class. */
@Schema({ collection: "stations", timestamps: true })
export class StationSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true })
  code: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  ownerId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 80 })
  name: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 200 })
  address: string;

  @Prop({ type: Number, required: true, min: -90, max: 90 })
  latitude: number;

  @Prop({ type: Number, required: true, min: -180, max: 180 })
  longitude: number;

  @Prop({ type: [SchemaFactory.createForClass(ConnectorSchemaClass)], required: true, validate: (v: unknown[]) => v.length >= 1 && v.length <= 6 })
  connectors: ConnectorSchemaClass[];

  @Prop({ type: Number, min: MIN_TARIFF_PAISE_PER_KWH, max: MAX_TARIFF_PAISE_PER_KWH })
  tariffPaisePerKwh?: number;

  @Prop({ type: String, enum: STATION_STATUSES, default: "available" })
  status: StationStatus;

  @Prop({ type: String, enum: OWNER_STATUSES })
  statusBeforeBlock?: OwnerStatus | null;

  @Prop({ type: String, default: "", maxlength: 500 })
  blockReason: string;

  @Prop({ type: String, enum: PROVIDER_TYPES, required: true })
  providerType: ProviderType;

  @Prop({ type: String, enum: REVIEW_STATUSES, default: "pending", index: true })
  reviewStatus: ReviewStatus;

  @Prop({ type: String, default: "", maxlength: 500 })
  reviewNote: string;

  @Prop({ type: Date })
  reviewedAt?: Date;

  @Prop({ type: [SchemaFactory.createForClass(ReviewEntrySchemaClass)], default: [] })
  reviewHistory: ReviewEntrySchemaClass[];

  @Prop({ type: SchemaFactory.createForClass(PendingChangeSchemaClass) })
  pendingChange?: PendingChangeSchemaClass;

  @Prop({ type: SchemaFactory.createForClass(ChangeDecisionSchemaClass) })
  changeDecision?: ChangeDecisionSchemaClass;

  @Prop({ type: Boolean, default: false })
  blocked: boolean;

  @Prop({ type: Number, required: true, default: 1 })
  syncVersion: number;

  @Prop({ type: Number, required: true, default: 0 })
  syncedVersion: number;

  @Prop({ type: SchemaFactory.createForClass(NoticedSchemaClass) })
  noticed?: NoticedSchemaClass;

  createdAt: Date;
  updatedAt: Date;
}

export const StationSchema = SchemaFactory.createForClass(StationSchemaClass);

StationSchema.index({ ownerId: 1, createdAt: -1 });
// The outbox relay looks for stations with notices still to send.
StationSchema.index({ syncVersion: 1, syncedVersion: 1 });
