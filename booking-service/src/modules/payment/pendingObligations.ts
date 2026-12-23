import { Booking } from "../booking/models/booking.model";
import { WalkIn } from "../walkin/models/walkIn.model";
import { getDependencies } from "../../config/dependencies";
import type { IWalletHolds } from "../../interfaces/core/money";
import { BookingRequest } from "../booking/models/bookingRequest.model";
import { STUCK_ATTEMPTS } from "../../shared/utils/sweepFailure";

/*
 * Everything a booking or walk-in still owes, for an operator to look at. Read only: it changes nothing and settles nothing.
 * Ids, kinds, times and failure reasons only: no amounts, names or contacts.
 */

export interface PendingObligation {
  entity: "booking" | "walk_in";
  id: string;
  obligation: "payment_claim" | "owner_payout" | "driver_refund" | "booking_fee_refund" | "booking_fee_hold" | "expiry";
  /** When this became owed (or, for a claim, when it was first found stuck; for expiry, when the slot began). */
  since?: Date;
  ageMinutes?: number;
  attempts: number;
  lastAttemptAt?: Date;
  lastError?: string;
  nextAttemptAt?: Date;
  /** Owed for longer than the threshold, or failed STUCK_ATTEMPTS times. */
  stuck: boolean;
}

export const DEFAULT_STUCK_AFTER_MS = 15 * 60_000;

/** The booking fees the wallet (in the wallet service) holds and has not finished with. */
type OpenHolds = () => Promise<IWalletHolds[]>;

type Row = Omit<PendingObligation, "ageMinutes" | "stuck">;

const rowsOf = async (now: Date, openHolds: OpenHolds): Promise<Row[]> => {
  const rows: Row[] = [];
  const add = (row: Row) => rows.push(Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== null)) as unknown as Row);

  for (const [entity, model] of [
    ["booking", Booking],
    ["walk_in", WalkIn],
  ] as const) {
    const sessions = model as unknown as typeof Booking;
    for (const s of await sessions.find({ status: "awaiting_payment", "payment.state": "processing" }).lean()) {
      const p = s.payment!;
      add({
        entity,
        id: s._id.toString(),
        obligation: "payment_claim",
        since: p.recoverySince ?? p.claimedAt,
        attempts: p.recoveryAttempts ?? 0,
        lastAttemptAt: p.lastRecoveryAt,
        lastError: p.lastError,
        nextAttemptAt: p.nextRecoveryAt,
      });
    }
    for (const s of await sessions.find({ "payout.state": "pending" }).lean()) {
      const p = s.payout!;
      const since = s.completedAt ?? s.writtenOffAt ?? s.cancelledAt ?? s.updatedAt;
      add({ entity, id: s._id.toString(), obligation: "owner_payout", since, attempts: p.attempts ?? 0, lastAttemptAt: p.lastAttemptAt, lastError: p.lastError, nextAttemptAt: p.nextAttemptAt });
    }
  }

  for (const [field, obligation] of [
    ["closureRefund", "driver_refund"],
    ["refundObligation", "booking_fee_refund"],
  ] as const) {
    for (const b of await Booking.find({ [`${field}.state`]: "pending" }).lean()) {
      const o = b[field]!;
      const since = b.cancelledAt ?? b.rejectedAt ?? b.completedAt ?? b.updatedAt;
      add({ entity: "booking", id: b._id.toString(), obligation, since, attempts: o.attempts ?? 0, lastAttemptAt: o.lastAttemptAt, lastError: o.lastError, nextAttemptAt: o.nextAttemptAt });
    }
  }

  // Booking fees taken and not yet settled (or returned with history still to write). The id is the booking the fee was for.
  // One from before fee times were kept is never returned automatically; its request's time stands in.
  for (const w of await openHolds()) {
    for (const h of (w.requestHolds ?? []).filter((x) => x.state === "held" || x.owesLines)) {
      const record = h.at && h.bookingId ? null : await BookingRequest.findOne({ userId: w.userId, clientRequestId: h.key }).lean();
      const id = h.bookingId ?? record?.bookingId ?? w.userId;
      add({ entity: "booking", id: id.toString(), obligation: "booking_fee_hold", since: h.at ?? record?.createdAt, attempts: h.attempts ?? 0, lastError: h.lastError, nextAttemptAt: h.retryAt });
    }
  }

  // Unanswered past the slot's start: expiry has not run, or keeps failing.
  const unanswered = {
    startsAt: { $lte: now },
    $or: [{ status: "pending" as const }, { status: "confirmed" as const, "cancellationRequest.requestedAt": { $exists: true }, "cancellationRequest.decision": { $exists: false } }],
  };
  for (const b of await Booking.find(unanswered).lean()) {
    const f = b.expiryFailure;
    add({
      entity: "booking",
      id: b._id.toString(),
      obligation: "expiry",
      since: b.startsAt,
      attempts: f?.attempts ?? 0,
      lastAttemptAt: f?.lastAttemptAt,
      lastError: f?.lastError,
      nextAttemptAt: f?.nextAttemptAt,
    });
  }
  return rows;
};

/** The obligations still open, the oldest first. */
export async function listPendingObligations(
  now: Date = new Date(),
  stuckAfterMs: number = DEFAULT_STUCK_AFTER_MS,
  openHolds: OpenHolds = () => getDependencies().core.openHolds(),
): Promise<PendingObligation[]> {
  return (await rowsOf(now, openHolds))
    .map((r) => {
      const ageMs = r.since ? Math.max(0, now.getTime() - r.since.getTime()) : undefined;
      return { ...r, ...(ageMs === undefined ? {} : { ageMinutes: Math.floor(ageMs / 60_000) }), stuck: r.attempts >= STUCK_ATTEMPTS || (ageMs ?? 0) >= stuckAfterMs };
    })
    .sort((a, b) => (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0));
}
