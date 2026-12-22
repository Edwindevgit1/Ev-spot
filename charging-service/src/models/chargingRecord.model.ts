import mongoose, { Schema, type Types } from "mongoose";

export const SESSION_KINDS = ["booking", "walk_in"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * Where the energy of a stopped session stands with the booking service:
 * none (still charging), pending (to be sent), recorded (it finished the session with this reading), already_finished (the
 * owner had entered the energy first), refused (it cannot take this reading; the owner enters it), abandoned (the charger
 * never said stop, and another session began on it).
 */
export const REPORT_STATES = ["none", "pending", "recorded", "already_finished", "refused", "abandoned"] as const;
export type ReportState = (typeof REPORT_STATES)[number];

/** Readings kept with a record; older ones are dropped. A reading a minute keeps over eight hours. */
export const MAX_READINGS = 500;

export interface IReading {
  at: Date;
  meterWh: number;
  powerKw?: number;
  socPercent?: number;
}

/** What one charger measured during one booking or walk-in session: the energy record. */
export interface IChargingRecord {
  _id: Types.ObjectId;
  chargerId: Types.ObjectId;
  stationId: Types.ObjectId;
  chargerIndex: number;
  kind: SessionKind;
  sessionId: Types.ObjectId;
  userId: Types.ObjectId;
  ownerId: Types.ObjectId;
  stationName: string;
  chargerLabel: string;
  batteryKwh?: number;
  expectedKwh?: number;
  status: "charging" | "stopped";
  /** The meter's running total, in watt-hours, at the start, at the latest reading, and as sent with the stop. */
  meterStartWh: number;
  lastMeterWh: number;
  meterStopWh?: number;
  powerKw?: number;
  socPercent?: number;
  readings: IReading[];
  startedAt: Date;
  lastReadingAt: Date;
  stoppedAt?: Date;
  /** Energy delivered, set when the session stops. */
  consumedKwh?: number;
  report: {
    state: ReportState;
    attempts: number;
    nextAttemptAt?: Date;
    /** The energy the booking service holds for the session. */
    bookedKwh?: number;
    reason?: string;
  };
}

const readingSchema = new Schema<IReading>({ at: { type: Date, required: true }, meterWh: { type: Number, required: true }, powerKw: Number, socPercent: Number }, { _id: false });

const recordSchema = new Schema<IChargingRecord>(
  {
    chargerId: { type: Schema.Types.ObjectId, required: true },
    stationId: { type: Schema.Types.ObjectId, required: true },
    chargerIndex: { type: Number, required: true },
    kind: { type: String, enum: SESSION_KINDS, required: true },
    sessionId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    stationName: { type: String, required: true },
    chargerLabel: { type: String, required: true },
    batteryKwh: Number,
    expectedKwh: Number,
    status: { type: String, enum: ["charging", "stopped"], required: true },
    meterStartWh: { type: Number, required: true, min: 0 },
    lastMeterWh: { type: Number, required: true, min: 0 },
    meterStopWh: Number,
    powerKw: Number,
    socPercent: Number,
    readings: { type: [readingSchema], default: [] },
    startedAt: { type: Date, required: true },
    lastReadingAt: { type: Date, required: true },
    stoppedAt: Date,
    consumedKwh: Number,
    report: {
      state: { type: String, enum: REPORT_STATES, required: true },
      attempts: { type: Number, required: true, default: 0 },
      nextAttemptAt: Date,
      bookedKwh: Number,
      reason: String,
    },
  },
  { timestamps: true },
);
// One session at a time on a charger, whatever two requests do at once.
recordSchema.index({ chargerId: 1 }, { unique: true, partialFilterExpression: { status: "charging" } });
recordSchema.index({ chargerId: 1, startedAt: -1 });
recordSchema.index({ kind: 1, sessionId: 1, startedAt: -1 });
recordSchema.index({ ownerId: 1, startedAt: -1 });
recordSchema.index({ "report.state": 1, "report.nextAttemptAt": 1 });

export const ChargingRecord = (mongoose.models.ChargingRecord as mongoose.Model<IChargingRecord> | undefined) ?? mongoose.model<IChargingRecord>("ChargingRecord", recordSchema);
