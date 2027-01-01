import type { Logger } from "@nestjs/common";

/** What a background sweep could not finish. Ids and classifications only: never amounts, names, contacts or credentials. */
export interface SweepFailure {
  entity: "booking" | "walk_in";
  id: string;
  obligation: "payment_claim" | "owner_payout" | "wallet_marker" | "driver_refund" | "booking_fee_refund" | "orphan_booking" | "expiry" | "booking_fee_hold" | "offline_cancel";
  /** How many attempts have been made, this one included. 0 where attempts are not counted. */
  attempts: number;
  reason: string;
}

export type OnSweepFailure = (failure: SweepFailure) => void;

/** From this many failed attempts an obligation is reported as stuck (logged as an error). */
export const STUCK_ATTEMPTS = 5;

/** Where a sweep says what it did: Nest's Logger. */
export type SweepLogger = Pick<Logger, "warn" | "error">;

/** One log line per failed obligation. */
export function logSweepFailure(log: SweepLogger, failure: SweepFailure): void {
  if (failure.attempts >= STUCK_ATTEMPTS) log.error("Obligation stuck", { ...failure });
  else log.warn("Obligation failed, will retry", { ...failure });
}
