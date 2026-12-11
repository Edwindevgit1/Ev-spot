import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";

/**
 * What a POST /bookings attempt (or a failure before it) means for the action. The rule that matters: only an answer that
 * proves nothing was created counts as a failure. Anything ambiguous is `unknown` and is reconciled, never retried as new.
 *  - session_expired: EV Spot said 401. Its auth runs before any booking work, so nothing was created.
 *  - refused: any other 4xx. EV Spot refused the request (and returns any fee it took itself).
 *  - unknown: a timeout, network failure, 5xx or unreadable answer (the booking may have been made), and EV Spot's own
 *    409 REQUEST_IN_PROGRESS (an earlier attempt with the same key is still running there).
 */
export type BookingFailure = { kind: "session_expired" } | { kind: "refused"; code: string; message: string } | { kind: "unknown"; code: string };

/** Longest EV Spot message kept, as shown to the driver. */
const MAX_MESSAGE = 300;

export function classifyBookingError(e: unknown): BookingFailure | null {
  if (e instanceof EvSpotApiError) {
    if (e.status === 401) return { kind: "session_expired" };
    if (e.code === "REQUEST_IN_PROGRESS") return { kind: "unknown", code: "REQUEST_IN_PROGRESS" };
    if (e.status >= 400 && e.status < 500) return { kind: "refused", code: e.code ?? `HTTP_${e.status}`, message: e.message.slice(0, MAX_MESSAGE) };
    return { kind: "unknown", code: `HTTP_${e.status}` };
  }
  if (e instanceof EvSpotUnavailableError) return { kind: "unknown", code: e.reason.toUpperCase() };
  return null;
}

/** Fixed driver-facing text for the codes this service sets itself. EV Spot's own refusals keep EV Spot's message. */
export const FAILURE_TEXT: Record<string, string> = {
  SLOT_UNAVAILABLE: "That slot is no longer available.",
  DETAILS_CHANGED: "The booking details changed since you reviewed them. Please review the new request.",
  INSUFFICIENT_BALANCE: "Your wallet balance is too low for the booking fee. Add money to your wallet and try again.",
  UPSTREAM_UNAVAILABLE: "EV Spot could not be reached, so the request was not sent.",
  NOT_CREATED: "The request did not go through: no booking was found in your bookings.",
};
