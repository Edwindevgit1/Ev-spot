import { bookingReference } from "../bookings/booking.rules";
import type { PayableSession } from "./domain/payable-session";
import type { CorrectionBlockedReason, CorrectionInfoDto } from "./dto/energy-correction.dto";
import type { AttentionItemDto, WriteOffBlockedReason } from "./dto/payment-attention.dto";
import { revisionOf } from "./payment-revision";
import type { SessionRules } from "./session-rules";

/*
 * Phase 7d: what the owner of a station, and an admin, are shown about a session's payment, decided here by the server so the client
 * never works out eligibility or prices. Read-only mappers: nothing here writes. What is never sent: wallet markers, the claim, the
 * claim token, idempotency keys, the payout, actor ids, or an admin's identity or reason (an owner sees only that EV Spot support acted).
 */

export const MAX_CORRECTIONS = 3;

export function toCorrectionInfo(a: SessionRules, s: PayableSession): CorrectionInfoDto {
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

export function toAttentionItem(a: SessionRules, s: PayableSession, driverName: string, now: Date): AttentionItemDto {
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
