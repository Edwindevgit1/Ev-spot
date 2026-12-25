/** How long a payment attempt may hold its claim before another request or the sweep may take it over. For crash recovery only: it never changes what a session is owed or cancels anything. */
export const PAYMENT_LEASE_MS = 60_000;

/** The wait before the sweep first looks at a payout, and how it grows after each failed try (capped). */
export const PAYOUT_FIRST_TRY_MS = 0;
export const PAYOUT_RETRY_BASE_MS = 30_000;
export const PAYOUT_RETRY_MAX_MS = 15 * 60_000;

/** The wait after the given failed attempt (1 is the first): doubling from the base, capped. For payouts and claim recovery. */
export const retryDelay = (attempts: number): number => Math.min(PAYOUT_RETRY_BASE_MS * 2 ** (attempts - 1), PAYOUT_RETRY_MAX_MS);

/** The wallet keeps a payment's marker at least this long. A marker only matters while a payment can still be resumed or a stale worker could still wake up. */
export const MARKER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** How many sessions of each kind one sweep pass looks at. */
export const SWEEP_BATCH = 50;

export const energyKey = (sessionId: string): string => `energy:${sessionId}`;
export const debitLineKey = (key: string): string => `${key}#debit`;
/** The refund a booking's cancellation, rejection or completion owes the driver (not the keyed booking fee, which has its own wallet entry). One per booking. */
export const closureRefundKey = (bookingId: string): string => `closure:${bookingId}`;
export const creditLineKey = (key: string): string => `${key}#earn`;
