import type { ChargingRecordDto } from "./dto/charging-record.dto";
import { type IChargingRecord, kwhBetween } from "./domain/charging-record";

export const toChargingRecordDto = (r: IChargingRecord): ChargingRecordDto => ({
  id: r._id.toString(),
  kind: r.kind,
  sessionId: r.sessionId.toString(),
  stationName: r.stationName,
  chargerLabel: r.chargerLabel,
  status: r.status,
  consumedKwh: r.consumedKwh ?? kwhBetween(r.meterStartWh, r.lastMeterWh),
  ...(r.expectedKwh != null ? { expectedKwh: r.expectedKwh } : {}),
  ...(r.powerKw != null ? { powerKw: r.powerKw } : {}),
  ...(r.socPercent != null ? { socPercent: r.socPercent } : {}),
  startedAt: r.startedAt.toISOString(),
  lastReadingAt: r.lastReadingAt.toISOString(),
  ...(r.stoppedAt ? { stoppedAt: r.stoppedAt.toISOString() } : {}),
  billing: {
    state: r.report.state,
    ...(r.report.bookedKwh != null ? { bookedKwh: r.report.bookedKwh } : {}),
    // Why a send is waiting is for the logs; why a reading was refused is for the owner, who now enters it.
    ...(r.report.state === "refused" && r.report.reason ? { reason: r.report.reason } : {}),
  },
});
