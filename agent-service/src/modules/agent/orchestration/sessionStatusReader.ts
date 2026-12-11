import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { EvSpotBooking, EvSpotChargingInfo, EvSpotPaymentInfo, EvSpotWalkIn } from "../../evspot/evspot.api.js";

/**
 * Reads the driver's own payment and charging status from EV Spot, for the deterministic status route (orchestrator.ts). It is
 * deliberately not a model tool: the model never reaches these reads and is given no way to ask for them. It takes only the two
 * list reads, as functions, from the composition root, so it has no way to create, pay, correct or control anything.
 *
 * EV Spot answers each read with the calling driver's own sessions only (the driver's own credentials are sent), and the
 * request names no session id, so another driver's session can be neither named nor read.
 */
export interface SessionStatusSource {
  bookings(creds: UpstreamCredentials, requestId?: string): Promise<EvSpotBooking[]>;
  walkIns(creds: UpstreamCredentials, requestId?: string): Promise<EvSpotWalkIn[]>;
}

/** The most sessions one answer covers: the newest ones. */
export const MAX_SESSIONS = 4;

/** One session as the agent reports it. Server values only: `payment` and `charging` are exactly what EV Spot sent (or absent). */
export interface SessionStatusRow {
  kind: "booking" | "walk-in";
  /** A booking's reference. A walk-in has none. */
  reference?: string;
  stationName: string;
  /** The session's own status, as EV Spot reports it. */
  status: string;
  /** When it was requested or booked (ISO): how the newest are chosen. */
  recordedAt: string;
  payment?: EvSpotPaymentInfo;
  charging?: EvSpotChargingInfo;
}
export interface SessionStatusData {
  sessions: SessionStatusRow[];
  /** Sessions EV Spot has for this driver that are not in `sessions` (older ones). */
  olderNotShown: number;
  scope: "booking" | "walk-in" | "both";
}

export type SessionStatusResult = { ok: true; data: SessionStatusData } | { ok: false; code: "SESSION_EXPIRED" | "UNVERIFIED"; reason: string };

const when = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};
const bookingRow = (b: EvSpotBooking): SessionStatusRow => ({
  kind: "booking",
  reference: b.reference,
  stationName: b.stationName,
  status: b.status,
  recordedAt: b.bookedAt,
  ...(b.payment ? { payment: b.payment } : {}),
  ...(b.charging ? { charging: b.charging } : {}),
});
const walkInRow = (w: EvSpotWalkIn): SessionStatusRow => ({
  kind: "walk-in",
  stationName: w.stationName,
  status: w.status,
  recordedAt: w.requestedAt,
  ...(w.payment ? { payment: w.payment } : {}),
  ...(w.charging ? { charging: w.charging } : {}),
});

export class SessionStatusReader {
  constructor(
    private _source: SessionStatusSource,
    private _logger: ILogger,
  ) {}

  async read(driver: DriverSession, kind: "booking" | "walk-in" | undefined, requestId?: string): Promise<SessionStatusResult> {
    try {
      // Either read failing fails the whole answer: a half answer ("no walk-ins") could be taken for a fact.
      const [bookings, walkIns] = await Promise.all([
        kind !== "walk-in" ? this._source.bookings(driver.credentials, requestId) : Promise.resolve([] as EvSpotBooking[]),
        kind !== "booking" ? this._source.walkIns(driver.credentials, requestId) : Promise.resolve([] as EvSpotWalkIn[]),
      ]);
      const all = [...bookings.map(bookingRow), ...walkIns.map(walkInRow)].sort((a, b) => when(b.recordedAt) - when(a.recordedAt));
      return { ok: true, data: { sessions: all.slice(0, MAX_SESSIONS), olderNotShown: Math.max(0, all.length - MAX_SESSIONS), scope: kind ?? "both" } };
    } catch (e) {
      if (e instanceof EvSpotApiError && e.status === 401) return { ok: false, code: "SESSION_EXPIRED", reason: "Your session has expired. Please sign in again." };
      if (e instanceof EvSpotUnavailableError) this._logger.warn("EV Spot unavailable reading session status", { reason: e.reason, requestId });
      else this._logger.error("Reading session status failed", { err: e, requestId });
      return { ok: false, code: "UNVERIFIED", reason: e instanceof EvSpotUnavailableError ? `unavailable:${e.reason}` : e instanceof EvSpotApiError ? `rejected:${e.status}` : "internal" };
    }
  }
}
