import type { IChargingRecordDTO } from "@/dtos/charging.dto";
import type { IChargingRecord } from "@/models/chargingRecord.model";
import { kwhBetween } from "@/services/charging/charging.service";

export const toChargingRecordDTO = (r: IChargingRecord): IChargingRecordDTO => ({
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
