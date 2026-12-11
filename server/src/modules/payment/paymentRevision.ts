import type { IEnergyPayment } from "./energyPayment.types.js";

/*
 * The payment revision: a counter that goes up by exactly one, in the same atomic update, every time the authoritative amount of a
 * session's energy payment changes, and at no other time. The operations that change the amount are an owner's energy correction
 * (the amount becomes a different one) and an admin's write-off (the amount due becomes "closed": 0 due). Nothing else does: not a read,
 * not a payment attempt, retry, takeover or sweep, not a payout step, and not the payment completing (the amount is the same figure,
 * now paid). A session that has never changed is at revision 0.
 *
 * A session from before this counter existed has no `revision`; it is at its correction count (0 if it was never corrected), which is
 * what the counter would have said, so the next change continues from there and the number never goes backwards.
 */
export const revisionOf = (payment?: Pick<IEnergyPayment, "revision" | "corrections">): number => payment?.revision ?? payment?.corrections ?? 0;

/** Matches a session only while it is still at the revision that was read, whether or not that session has a stored revision yet. */
export const revisionFilter = (payment?: Pick<IEnergyPayment, "revision" | "corrections">): Record<string, unknown> => {
  if (payment?.revision !== undefined) return { "payment.revision": payment.revision };
  const corrections = payment?.corrections ?? 0;
  return {
    "payment.revision": { $exists: false },
    ...(corrections === 0 ? { $or: [{ "payment.corrections": { $exists: false } }, { "payment.corrections": 0 }] } : { "payment.corrections": corrections }),
  };
};
