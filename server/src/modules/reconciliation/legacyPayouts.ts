/*
 * Owner credits from the first walk-in code carry neither a session id nor a request key, so no record says which walk-in
 * they paid for. A pair is inferred only when it is the only reading of both sides: the walk-in has exactly one credit that
 * fits, and that credit fits exactly one walk-in. Anything else is left unmatched. Nothing is written.
 */
import { creditLineKey, energyKey } from "../payment/energyPayment.constants.js";
import { groupBy, type Line, type Row } from "./records.js";

/**
 * The credit was written by the same request as the driver's debit, straight after it (milliseconds, where seen). The window
 * is kept short: a credit written later than this is left for a person to look at.
 */
export const LEGACY_PAYOUT_WINDOW_MS = 5_000;

export interface InferredMatch {
  walkInId: string;
  ownerId: string;
  debitLineId: string;
  creditLineId: string;
  amountPaise: number;
  /** How long after the driver's debit the owner's credit was written. */
  gapMs: number;
  evidence: string;
}

export interface LegacyPayouts {
  /** By walk-in id. */
  inferred: Map<string, InferredMatch>;
  /** Walk-ins that could not be matched because there was more than one reading: the credits that fit, by walk-in id. */
  contested: Map<string, string[]>;
}

export function matchLegacyPayouts(walkIns: Row[], lines: Line[], byId: Map<string, Line>, commissionOf: Map<string, Row>): LegacyPayouts {
  const keys = new Set(lines.flatMap((l) => (l.requestKey ? [`${l.userId}|${l.requestKey}`] : [])));
  // A commission record names the credit it was paid with: that credit is spoken for.
  const named = new Set([...commissionOf.values()].flatMap((c) => (c.ownerWalletTransactionId ? [String(c.ownerWalletTransactionId)] : [])));
  const credits = groupBy(
    lines.filter((l) => l.type === "earning" && l.direction === "credit" && !l.bookingId && !l.requestKey && !named.has(l._id)),
    (l) => `${l.userId}|${l.amountPaise}`,
  );

  const candidates: { walkInId: string; ownerId: string; debit: Line; amountPaise: number; fits: Line[] }[] = [];
  /** How many walk-ins each credit fits. */
  const wanted = new Map<string, number>();
  for (const s of walkIns) {
    if (s.status !== "completed" || !s.ownerId || s.payout) continue;
    const ownerId = String(s.ownerId);
    const commission = commissionOf.get(s._id);
    if (commission?.ownerWalletTransactionId || keys.has(`${ownerId}|${creditLineKey(energyKey(s._id))}`)) continue;
    const amountPaise: number | undefined = commission ? commission.ownerNetPaise : s.ownerEarnedPaise;
    // Without the driver's own debit, named by the session, there is no moment to measure from.
    const debit = byId.get(String(s.paymentTransactionId));
    if (!amountPaise) continue;
    const sameAmount = credits.get(`${ownerId}|${amountPaise}`) ?? [];
    const completed: number | undefined = s.completedAt?.getTime();
    if (!debit || debit.createdAt === undefined || debit.userId !== String(s.userId) || debit.direction !== "debit" || debit.amountPaise !== s.consumedPaise) {
      // It cannot be matched, but a credit written around its completion may well be its own, so that credit is not surely another's.
      for (const c of sameAmount) {
        if (completed !== undefined && c.createdAt !== undefined && Math.abs(c.createdAt - completed) <= LEGACY_PAYOUT_WINDOW_MS) wanted.set(c._id, (wanted.get(c._id) ?? 0) + 1);
      }
      continue;
    }
    // The old code charged the driver, completed the walk-in, then credited the owner: the credit comes after both.
    const earliest = Math.max(debit.createdAt, completed ?? debit.createdAt);
    const fits = sameAmount.filter((c) => c.createdAt !== undefined && c.createdAt >= earliest && c.createdAt - debit.createdAt! <= LEGACY_PAYOUT_WINDOW_MS);
    if (fits.length === 0) continue;
    for (const c of fits) wanted.set(c._id, (wanted.get(c._id) ?? 0) + 1);
    candidates.push({ walkInId: s._id, ownerId, debit, amountPaise, fits });
  }

  const result: LegacyPayouts = { inferred: new Map(), contested: new Map() };
  for (const { walkInId, ownerId, debit, amountPaise, fits } of candidates) {
    const credit = fits[0]!;
    if (fits.length > 1 || wanted.get(credit._id)! > 1) {
      result.contested.set(
        walkInId,
        fits.map((c) => c._id),
      );
      continue;
    }
    const gapMs = credit.createdAt! - debit.createdAt!;
    result.inferred.set(walkInId, {
      walkInId,
      ownerId,
      debitLineId: debit._id,
      creditLineId: credit._id,
      amountPaise,
      gapMs,
      evidence: `Same owner and exact amount; written ${gapMs} ms after the driver's debit that the walk-in names; no other credit fits this walk-in and no other walk-in fits this credit. Inferred from these, not recorded.`,
    });
  }
  return result;
}
