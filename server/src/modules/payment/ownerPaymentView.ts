import { bookingReference } from "../booking/mappers/booking.mapper.js";
import type { PayableSession, SessionAdapter } from "./energyPayment.service.js";
import { revisionOf } from "./paymentRevision.js";

/*
 * Phase 7d: what the owner of a station, and an admin, are shown about a session's payment, decided here by the server so the client
 * never works out eligibility or prices. Read-only mappers: nothing here writes. What is never sent: wallet markers, the claim, the
 * claim token, idempotency keys, the payout, actor ids, or an admin's identity or reason (an owner sees only that EV Spot support acted).
 */

export const MAX_CORRECTIONS = 3;

/** Why the owner cannot correct the energy now. */
export type CorrectionBlockedReason = "not_awaiting_payment" | "payment_in_progress" | "limit_reached";

export interface ICorrectionEntryDTO {
  at: string;
  /** The station's owner, or EV Spot support. */
  by: "owner" | "support";
  action: "energy_corrected" | "written_off";
  /** The owner's own reason. Never sent for a support entry. */
  reason?: string;
  kwhBefore?: number;
  kwhAfter?: number;
  paiseBefore: number;
  paiseAfter: number;
}

export interface ICorrectionInfoDTO {
  /** Whether the server would accept a correction right now. */
  canCorrect: boolean;
  blockedReason?: CorrectionBlockedReason;
  used: number;
  max: number;
  /** What the session records now: the energy and the amount due (only while awaiting payment). */
  currentKwh?: number;
  currentPaise?: number;
  history: ICorrectionEntryDTO[];
}

export function toCorrectionInfo(a: SessionAdapter, s: PayableSession): ICorrectionInfoDTO {
  const used = s.payment?.corrections ?? 0;
  const awaiting = s.status === "awaiting_payment" && a.dueOf(s) > 0;
  const blockedReason: CorrectionBlockedReason | undefined = !awaiting
    ? "not_awaiting_payment"
    : s.payment?.state === "processing"
      ? "payment_in_progress"
      : used >= MAX_CORRECTIONS
        ? "limit_reached"
        : undefined;
  return {
    canCorrect: blockedReason === undefined,
    ...(blockedReason ? { blockedReason } : {}),
    used,
    max: MAX_CORRECTIONS,
    ...(awaiting ? { currentKwh: a.kwhOf(s), currentPaise: a.dueOf(s) } : {}),
    history: (s.payment?.audit ?? []).map((e) => ({
      at: e.at.toISOString(),
      by: e.actorRole === "owner" ? ("owner" as const) : ("support" as const),
      action: e.action,
      ...(e.actorRole === "owner" ? { reason: e.reason } : {}),
      ...(e.kwhBefore !== undefined ? { kwhBefore: e.kwhBefore } : {}),
      ...(e.kwhAfter !== undefined ? { kwhAfter: e.kwhAfter } : {}),
      paiseBefore: e.paiseBefore,
      paiseAfter: e.paiseAfter,
    })),
  };
}

/** Why an admin cannot write a session off now. `prepaid_needs_review`: a booking with energy paid up front, which a write-off cannot settle. */
export type WriteOffBlockedReason = "payment_in_progress" | "prepaid_needs_review";

export interface IAttentionItemDTO {
  kind: "booking" | "walk_in";
  id: string;
  /** A booking's reference. */
  reference?: string;
  driverName: string;
  stationName: string;
  payment: {
    /** unpaid: waiting for the driver. processing: a payment attempt holds the session. */
    status: "unpaid" | "processing";
    amountDuePaise: number;
    revision: number;
    corrections: number;
  };
  /** When the energy was finished and the driver was asked to pay. */
  awaitingSince: string;
  /** When the current payment attempt started (processing only). */
  processingSince?: string;
  canWriteOff: boolean;
  writeOffBlockedReason?: WriteOffBlockedReason;
}

export interface IAttentionListDTO {
  items: IAttentionItemDTO[];
  /** True when more sessions are waiting than were listed. */
  truncated: boolean;
}

export function toAttentionItem(a: SessionAdapter, s: PayableSession, driverName: string, now: Date): IAttentionItemDTO {
  const processing = s.payment?.state === "processing";
  let blocked: WriteOffBlockedReason | undefined = processing ? "payment_in_progress" : undefined;
  if (!blocked) {
    try {
      a.writeOffOf(s, now); // pure: only says whether the write-off could be settled
    } catch {
      blocked = "prepaid_needs_review";
    }
  }
  const x = s as unknown as { completedAt?: Date; finishedAt?: Date; updatedAt: Date; stationName: string };
  return {
    kind: a.kind,
    id: s._id.toString(),
    ...(a.kind === "booking" ? { reference: bookingReference(s._id) } : {}),
    driverName,
    stationName: x.stationName,
    payment: { status: processing ? "processing" : "unpaid", amountDuePaise: a.dueOf(s), revision: revisionOf(s.payment), corrections: s.payment?.corrections ?? 0 },
    awaitingSince: (x.finishedAt ?? x.completedAt ?? x.updatedAt).toISOString(),
    ...(processing && s.payment?.claimedAt ? { processingSince: s.payment.claimedAt.toISOString() } : {}),
    canWriteOff: blocked === undefined,
    ...(blocked ? { writeOffBlockedReason: blocked } : {}),
  };
}
