import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";

export type SessionKind = "booking" | "walk_in";

/** What a charger has measured for one booking or walk-in (charging-service/). */
export interface ChargingRecord {
  id: string;
  status: "charging" | "stopped";
  /** Energy delivered so far, or in all once stopped. */
  consumedKwh: number;
  expectedKwh?: number;
  powerKw?: number;
  socPercent?: number;
  startedAt: string;
  lastReadingAt: string;
  stoppedAt?: string;
  billing: { state: "none" | "pending" | "recorded" | "already_finished" | "refused" | "abandoned"; bookedKwh?: number; reason?: string };
}

/** Null when no charger recorded this session. Quiet: it is asked every few seconds, and the page works without it. */
export async function getChargingRecord(kind: SessionKind, sessionId: string): Promise<ChargingRecord | null> {
  const res = await api.get<ApiEnvelope<{ record: ChargingRecord | null }>>(API_ROUTES.chargingSession(kind, sessionId), { quiet: true });
  return res.data.data?.record ?? null;
}
