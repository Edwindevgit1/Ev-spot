import mongoose, { type Document, Schema, type Types } from "mongoose";
import { CONNECTOR_TYPES, type ConnectorType } from "../../station/models/station.model.js";

/** AC or DC, as the charger is classed when the owner reserves it. */
export type WalkInChargerType = "AC" | "DC";

/**
 * requested: the driver is at the station and waits for a charger. accepted: a charger is reserved. charging: the
 * owner has the battery levels and the charge has started. awaiting_payment: charging is done, the driver can pay.
 * completed: paid. rejected: the station has no charger. cancelled: the driver left before charging started.
 */
export const WALK_IN_STATUSES = ["requested", "accepted", "charging", "awaiting_payment", "completed", "rejected", "cancelled"] as const;
export type WalkInStatus = (typeof WALK_IN_STATUSES)[number];
/** Walk-ins still in progress. A driver can have one of these at a time. */
export const ACTIVE_WALK_IN_STATUSES: readonly WalkInStatus[] = ["requested", "accepted", "charging", "awaiting_payment"];

export interface IWalkIn extends Document {
  userId: Types.ObjectId;
  ownerId: Types.ObjectId;
  stationId: Types.ObjectId;
  /** Copied when the driver asks, so the history reads right if the station or car changes. */
  stationName: string;
  stationCode?: string;
  carId: Types.ObjectId;
  carLabel: string;
  carBatteryKwh: number;
  carConnectorType: ConnectorType;
  /** The driver's name when they asked, so the owner can check who is arriving. */
  driverName?: string;
  /** Set when the owner accepts: which charger of the station (its place in the connector list), and its id. */
  chargerIndex?: number;
  chargerId?: string;
  chargerConnector?: ConnectorType;
  chargerType?: WalkInChargerType;
  chargerPowerKw?: number;
  /** Battery levels the owner entered when charging started, in percent, and the energy they imply. */
  socCurrent?: number;
  socTarget?: number;
  energyKwh?: number;
  /** The station's price per kWh when the driver asked. */
  tariffPaisePerKwh: number;
  /** Set when the owner finishes: the energy delivered and its exact price. */
  consumedKwh?: number;
  consumedPaise?: number;
  paymentTransactionId?: string;
  ownerEarnedPaise?: number;
  /** True while the walk-in is in progress. A unique index allows one per driver. */
  active: boolean;
  /** True while the walk-in holds a charger (accepted or charging). A unique index allows one per charger. */
  occupiesCharger: boolean;
  status: WalkInStatus;
  /** The owner's reason for declining, or who cancelled. */
  statusNote?: string;
  requestedAt: Date;
  acceptedAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  completedAt?: Date;
  rejectedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `walk_in_sessions`. Owned by the walk-in module. */
const walkInSchema = new Schema<IWalkIn>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    stationId: { type: Schema.Types.ObjectId, ref: "Station", required: true },
    stationName: { type: String, required: true, maxlength: 80 },
    stationCode: { type: String, maxlength: 20 },
    carId: { type: Schema.Types.ObjectId, ref: "Car", required: true },
    carLabel: { type: String, required: true, maxlength: 120 },
    carBatteryKwh: { type: Number, required: true, min: 1 },
    carConnectorType: { type: String, enum: CONNECTOR_TYPES, required: true },
    driverName: { type: String, maxlength: 80 },
    chargerIndex: { type: Number, min: 0 },
    chargerId: { type: String, maxlength: 40 },
    chargerConnector: { type: String, enum: CONNECTOR_TYPES },
    chargerType: { type: String, enum: ["AC", "DC"] },
    chargerPowerKw: { type: Number },
    socCurrent: { type: Number, min: 0, max: 99 },
    socTarget: { type: Number, min: 1, max: 100 },
    energyKwh: { type: Number, min: 0 },
    tariffPaisePerKwh: { type: Number, required: true, min: 0 },
    consumedKwh: { type: Number, min: 0 },
    consumedPaise: { type: Number, min: 0 },
    paymentTransactionId: { type: String },
    ownerEarnedPaise: { type: Number, min: 0 },
    active: { type: Boolean, required: true, default: true },
    occupiesCharger: { type: Boolean, required: true, default: false },
    status: { type: String, enum: WALK_IN_STATUSES, required: true },
    statusNote: { type: String, maxlength: 500 },
    requestedAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    completedAt: { type: Date },
    rejectedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true, collection: "walk_in_sessions" },
);

// One walk-in in progress per driver.
walkInSchema.index({ userId: 1, active: 1 }, { unique: true, partialFilterExpression: { active: true } });
// One charger, one session at a time.
walkInSchema.index({ stationId: 1, chargerIndex: 1 }, { unique: true, partialFilterExpression: { occupiesCharger: true } });
walkInSchema.index({ userId: 1, requestedAt: -1 });
walkInSchema.index({ stationId: 1, status: 1, requestedAt: -1 });

export const WalkIn = mongoose.model<IWalkIn>("WalkIn", walkInSchema);
