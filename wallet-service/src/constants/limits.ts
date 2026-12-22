/** What one test top-up may add, in rupees. */
export const MIN_TOPUP_RUPEES = 10;
export const MAX_TOPUP_RUPEES = 10000;

/** A payment's marker is kept at least this long. It only matters while a payment can still be resumed or a stale worker could still wake up. */
export const MARKER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** The history line of an energy or plan debit, and of the matching credit, for a payment key. */
export const debitLineKey = (key: string): string => `${key}#debit`;
export const creditLineKey = (key: string): string => `${key}#earn`;
