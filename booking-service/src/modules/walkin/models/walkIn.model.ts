import { type Document, Schema, type Types } from "mongoose";
import { mirrored } from "../../mirror/mirrored";
import { CONNECTOR_TYPES, type ConnectorType } from "../../station/station.types";
import { ENERGY_PAYMENT_INDEXES, energyPaymentSchemaFields, type IEnergyPayment, type IEnergyPayout } from "../../payment/energyPayment.types";
import { defineModel } from "../../../shared/utils/defineModel";

/** AC or DC, as the charger is classed when the owner reserves it. */
export type WalkInChargerType = "AC" | "DC";

/**
 * requested: the driver is at the station and waits for a charger. accepted: a charger is reserved. charging: the
 * owner has the battery levels and the charge has started. awaiting_payment: charging is done, the driver can pay.
 * completed: paid. rejected: the station has no charger. cancelled: the driver left before charging started.
 */
export const WALK_IN_STATUSES = ["requested", "accepted", "charging", "awaiting_payment", "completed", "rejected", "cancelled", "written_off"] as const;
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
  /**
   * The caller's idempotency key for the request (the agent service sends one; the web app does not). Unique per driver
   * and kept for good, so a repeat of the request, however late, returns this walk-in instead of making another.
   */
  clientRequestId?: string;
  /** SHA-256 of the normalised station and car ids the key was first used with. A repeat must match it. */
  requestHash?: string;
  /** The driver's payment for the energy, and the owner's payout (Phase 7a; see payment/energyPayment.types.ts). Absent on a walk-in made before they existed: it is simply due while it is awaiting payment. */
  payment?: IEnergyPayment;
  payout?: IEnergyPayout;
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
  /** An admin closed the unpaid energy without payment (status written_off). */
  writtenOffAt?: Date;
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
    ...energyPaymentSchemaFields(),
    clientRequestId: { type: String, maxlength: 64 },
    requestHash: { type: String, maxlength: 64 },
    active: { type: Boolean, required: true, default: true },
    occupiesCharger: { type: Boolean, required: true, default: false },
    status: { type: String, enum: WALK_IN_STATUSES, required: true },
    statusNote: { type: String, maxlength: 500 },
    requestedAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    completedAt: { type: Date },
    writtenOffAt: { type: Date },
    rejectedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true, collection: "walk_in_sessions" },
);

// One walk-in in progress per driver.
walkInSchema.index({ userId: 1, active: 1 }, { unique: true, partialFilterExpression: { active: true } });
// One walk-in per driver and request key, for good: a repeated or delayed request finds the walk-in it made. Only walk-ins
// requested with a key are in it.
walkInSchema.index({ userId: 1, clientRequestId: 1 }, { unique: true, partialFilterExpression: { clientRequestId: { $type: "string" } } });
// One charger, one session at a time.
walkInSchema.index({ stationId: 1, chargerIndex: 1 }, { unique: true, partialFilterExpression: { occupiesCharger: true } });
walkInSchema.index({ userId: 1, requestedAt: -1 });
walkInSchema.index({ stationId: 1, status: 1, requestedAt: -1 });
/* The sweeps' indexes (Phase 7a): attempts to resume, and payouts to apply. Partial and additive; created by ensureWalkInIndexes() with the rest. */
for (const i of ENERGY_PAYMENT_INDEXES) walkInSchema.index(i.key, { partialFilterExpression: i.partial });

mirrored(walkInSchema);
export const WalkIn = defineModel<IWalkIn>("WalkIn", walkInSchema);

/** The request-key index the idempotent POST /walk-ins depends on: unique per driver and key, keyed walk-ins only. */
export const isRequestKeyIndex = (i: { key: Record<string, unknown>; unique?: boolean; partialFilterExpression?: Record<string, unknown> }): boolean =>
  Object.keys(i.key).join(",") === "userId,clientRequestId" &&
  i.key.userId === 1 &&
  i.key.clientRequestId === 1 &&
  i.unique === true &&
  (i.partialFilterExpression?.clientRequestId as { $type?: unknown } | undefined)?.$type === "string";

/**
 * Builds the walk-in indexes that are missing (it never drops one), then checks that the request-key index is there exactly
 * as required. Throws otherwise: the server must not take requests without it, or a repeated keyed request could make a
 * second walk-in. Awaited at startup before the server listens.
 */
export async function ensureWalkInIndexes(): Promise<void> {
  await WalkIn.createIndexes();
  if (!(await WalkIn.collection.indexes()).some((i) => isRequestKeyIndex(i))) {
    throw new Error("The walk-in request-key index (unique on userId and clientRequestId, keyed walk-ins only) is missing or not as required.");
  }
}
