import { ObjectId } from "bson";
import type { IChargingRecord } from "../../../../domain/charging-record";

export interface RecordRow {
  [column: string]: any;
}

/** Leaves out what is not set, so a record says only what it knows. */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;
const oid = (v: string) => new ObjectId(v);

export const recordFrom = (r: RecordRow): IChargingRecord =>
  defined({
    _id: oid(r.id),
    chargerId: oid(r.charger_id),
    stationId: oid(r.station_id),
    chargerIndex: r.charger_index,
    kind: r.kind,
    sessionId: oid(r.session_id),
    userId: oid(r.user_id),
    ownerId: oid(r.owner_id),
    stationName: r.station_name,
    chargerLabel: r.charger_label,
    batteryKwh: r.battery_kwh,
    expectedKwh: r.expected_kwh,
    status: r.status,
    meterStartWh: r.meter_start_wh,
    lastMeterWh: r.last_meter_wh,
    meterStopWh: r.meter_stop_wh,
    powerKw: r.power_kw,
    socPercent: r.soc_percent,
    readings: (r.readings as { at: string }[]).map((x) => ({ ...x, at: new Date(x.at) })) as IChargingRecord["readings"],
    startedAt: r.started_at,
    lastReadingAt: r.last_reading_at,
    stoppedAt: r.stopped_at,
    consumedKwh: r.consumed_kwh,
    report: defined({
      state: r.report_state,
      attempts: r.report_attempts,
      nextAttemptAt: r.report_next_attempt_at,
      bookedKwh: r.report_booked_kwh,
      reason: r.report_reason,
    }) as IChargingRecord["report"],
  }) as IChargingRecord;

/** The column behind each field a stop may set. */
export const STOP_COLUMNS: Record<string, string> = {
  meterStopWh: "meter_stop_wh",
  lastMeterWh: "last_meter_wh",
  lastReadingAt: "last_reading_at",
  stoppedAt: "stopped_at",
  consumedKwh: "consumed_kwh",
  powerKw: "power_kw",
  socPercent: "soc_percent",
  "report.state": "report_state",
  "report.nextAttemptAt": "report_next_attempt_at",
  "report.reason": "report_reason",
  "report.bookedKwh": "report_booked_kwh",
};
