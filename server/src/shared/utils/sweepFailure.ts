import type { ILogger } from "./logger.js";

/** What a background sweep could not finish. Ids and classifications only: never amounts, names, contacts or credentials. */
export interface SweepFailure {
  entity: "booking" | "walk_in";
  id: string;
  obligation: "payment_claim" | "owner_payout" | "wallet_marker" | "driver_refund" | "booking_fee_refund" | "orphan_booking" | "expiry" | "booking_fee_hold";
  /** How many attempts have been made, this one included. 0 where attempts are not counted. */
  attempts: number;
  reason: string;
}

export type OnSweepFailure = (failure: SweepFailure) => void;

/** From this many failed attempts an obligation is reported as stuck (logged as an error). */
export const STUCK_ATTEMPTS = 5;

const MAX_REASON = 200;

/**
 * A short reason that is safe to store and log: the error's name and database code, and the first line of its message with
 * anything that could carry data removed (documents and key values, quoted text, URLs, emails, ids, long tokens, numbers).
 */
export function failureReason(error: unknown): string {
  const e = error as { name?: string; message?: unknown; code?: unknown; codeName?: unknown } | null;
  const code = typeof e?.codeName === "string" ? e.codeName : typeof e?.code === "number" || typeof e?.code === "string" ? String(e.code) : "";
  const label = [e?.name ?? "Error", code].filter(Boolean).join(" ");
  const message = (String(e?.message ?? error).split("\n")[0] ?? "")
    .replace(/\{.*$/, "<details>")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>")
    .replace(/(["'])(?:(?!\1).)*\1/g, "<value>")
    .replace(/\S+@\S+\.\S+/g, "<email>")
    .replace(/\b[0-9a-f]{24}\b/gi, "<id>")
    .replace(/[A-Za-z0-9_-]{32,}/g, "<token>")
    .replace(/(?<![A-Za-z0-9])\d{2,}/g, "<n>");
  return `${label}: ${message}`.slice(0, MAX_REASON);
}

/** One log line per failed obligation. */
export function logSweepFailure(log: ILogger, failure: SweepFailure): void {
  if (failure.attempts >= STUCK_ATTEMPTS) log.error("Obligation stuck", { ...failure });
  else log.warn("Obligation failed, will retry", { ...failure });
}
