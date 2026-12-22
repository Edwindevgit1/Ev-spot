import type { ReportState, SessionKind } from "@/models/chargingRecord.model";

/** One charging record, as the web app and a charger see it. */
export interface IChargingRecordDTO {
  id: string;
  kind: SessionKind;
  sessionId: string;
  stationName: string;
  chargerLabel: string;
  status: "charging" | "stopped";
  /** Energy delivered so far, or in all once stopped. */
  consumedKwh: number;
  expectedKwh?: number;
  powerKw?: number;
  socPercent?: number;
  startedAt: string;
  lastReadingAt: string;
  stoppedAt?: string;
  /** Where the reading stands with the session's bill. */
  billing: { state: ReportState; bookedKwh?: number; reason?: string };
}
