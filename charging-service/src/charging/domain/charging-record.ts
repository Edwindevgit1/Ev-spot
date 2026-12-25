import type { ObjectId } from "bson";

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

/** Energy between two meter totals, in kWh to two places. */
export const kwhBetween = (fromWh: number, toWh: number): number => Math.round((toWh - fromWh) / 10) / 100;

/** What one charger measured during one booking or walk-in session: the energy record. */
export interface IChargingRecord {
  _id: ObjectId;
  chargerId: ObjectId;
  stationId: ObjectId;
  chargerIndex: number;
  kind: SessionKind;
  sessionId: ObjectId;
  userId: ObjectId;
  ownerId: ObjectId;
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
