import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";

/**
 * What an EV Spot call for a walk-in means for the action. The rule that matters: only a refusal EV Spot itself gave proves
 * the call did nothing. Anything that leaves it unclear (a timeout, a dropped connection, a 5xx, an answer in the wrong shape)
 * is `unknown`, and is never turned into a failure.
 *  - session_expired: EV Spot said 401. Its authentication runs before any walk-in work, so nothing was created.
 *  - refused: any other 4xx.
 *  - unknown: the call may have been carried out.
 */
export type WalkInFailure = { kind: "session_expired" } | { kind: "refused"; code: string; message: string } | { kind: "unknown"; code: string };

/** Longest EV Spot message kept, as shown to the driver. */
const MAX_MESSAGE = 300;

export function classifyWalkInError(e: unknown): WalkInFailure | null {
  if (e instanceof EvSpotApiError) {
    if (e.status === 401) return { kind: "session_expired" };
    if (e.status >= 400 && e.status < 500) return { kind: "refused", code: e.code ?? `HTTP_${e.status}`, message: e.message.slice(0, MAX_MESSAGE) };
    return { kind: "unknown", code: `HTTP_${e.status}` };
  }
  if (e instanceof EvSpotUnavailableError) return { kind: "unknown", code: e.reason.toUpperCase() };
  return null;
}

/** Fixed driver-facing text for the codes this service sets itself. EV Spot's own refusals keep EV Spot's message. */
export const WALK_IN_FAILURE_TEXT: Record<string, string> = {
  CAR_UNAVAILABLE: "That car can't be used for a walk-in any more.",
  STATION_UNAVAILABLE: "That station can't take walk-in requests any more.",
  CONNECTOR_MISMATCH: "That station has no charger that fits your car's connector any more.",
  DETAILS_CHANGED: "The station's price changed since you reviewed it. Please review the new request.",
  ALREADY_ACTIVE: "You already have a walk-in in progress. Finish or cancel it first: it is on the map.",
  UPSTREAM_UNAVAILABLE: "EV Spot could not be reached, so the request was not sent.",
};

/**
 * What the driver is told of a walk-in, from EV Spot's own status and nothing else. A new request is only `requested`: it is
 * not accepted, and nothing is charging, until the station owner acts.
 */
export function walkInResultMessage(status: string): string {
  switch (status) {
    case "requested":
      return "Request sent to the station. The owner still has to accept it and choose the charger, and sending it doesn't start charging. No booking fee is taken: you pay for the energy you use, after charging.";
    case "accepted":
      return "The station owner accepted your request and reserved a charger.";
    case "charging":
      return "Charging has started.";
    case "awaiting_payment":
      return "Charging is finished. Your walk-in is waiting for payment.";
    case "completed":
      return "This walk-in is complete.";
    case "rejected":
      return "The station owner declined your request.";
    case "cancelled":
      return "This walk-in was cancelled.";
    case "written_off":
      return "EV Spot support closed this walk-in's payment. Nothing more is due.";
    default:
      return "Your walk-in request was sent. See it on the map.";
  }
}
