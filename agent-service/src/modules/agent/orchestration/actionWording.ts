import { TEMPLATES } from "./replies.js";

/*
 * What the assistant says about the driver's booking and walk-in requests, in fixed wording only. The wording comes from the
 * request's kind and its real status (and the status EV Spot reported for a walk-in), never from the model and never from
 * what the driver typed. Typing a reply in chat approves, rejects or changes nothing: only Approve or Reject on the request's
 * own card does, so every line here points there or describes a state, and none of it acts.
 *
 * The two kinds are different things and are never described as each other:
 *  - A booking reserves a slot: the driver approves the booking card, the booking request is sent, and the station owner
 *    still has to confirm it.
 *  - A walk-in is charging now, with no slot: the driver approves the walk-in card, a walk-in request is sent to the station,
 *    and the owner has to accept it and choose the charger. No booking fee or advance payment is taken. Approving does not
 *    start charging, and the driver pays for the energy actually used after charging.
 */

export type ActionKindName = "booking" | "walk_in";
export type ActionStatusName = "proposed" | "approving" | "succeeded" | "outcome_unknown" | "stale" | "failed_before_create" | "rejected" | "expired" | "cancelled" | "superseded";

/** What a turn knows of the driver's latest request: kind and status only, never an id, a hash or any detail to act on. */
export interface ActionSummary {
  kind: ActionKindName;
  status: ActionStatusName;
  /** For a walk-in that succeeded: the status EV Spot reported for the walk-in it made. */
  walkInStatus?: string;
}

/** A typed reply while a request waits for the driver, or while it is being sent or checked. Booking wording is Phase 5e's. */
export const WALK_IN_TEMPLATES = {
  USE_ACTION_CARD: "Typing a reply doesn't approve or reject a walk-in request. Use Approve or Reject on the walk-in card.",
  ACTION_IN_PROGRESS: "Your walk-in request is still being sent. The walk-in card shows its current status; typing a reply doesn't change it.",
  OUTCOME_UNKNOWN: "I'm still checking whether your walk-in request went through. The walk-in card shows the result as soon as it's known; typing a reply doesn't change it.",
  /** A question about cancelling a walk-in. EV Spot lets the driver cancel while it is requested or accepted (not once charging). */
  HOW_TO_CANCEL:
    "I can't cancel a walk-in from chat. You can cancel it yourself before charging starts: press Cancel on the walk-in card on the map, or Cancel walk-in in your profile. Nothing is charged, and the station is told. A request you haven't approved hasn't been sent to the station: use Reject on its walk-in card in this chat.",
} as const;

/** The booking request that is still unknown reads as before: still being processed. */
export function typedReplyText(a: Pick<ActionSummary, "kind" | "status">): string {
  if (a.kind === "walk_in")
    return a.status === "proposed" ? WALK_IN_TEMPLATES.USE_ACTION_CARD : a.status === "outcome_unknown" ? WALK_IN_TEMPLATES.OUTCOME_UNKNOWN : WALK_IN_TEMPLATES.ACTION_IN_PROGRESS;
  return a.status === "proposed" ? TEMPLATES.USE_ACTION_CARD : TEMPLATES.ACTION_IN_PROGRESS;
}

const WALK_IN_STATUS_LABEL: Record<string, string> = {
  requested: "requested",
  accepted: "accepted",
  charging: "charging",
  awaiting_payment: "awaiting payment",
  completed: "completed",
  rejected: "rejected",
  cancelled: "cancelled",
  written_off: "closed by support (nothing more is due)",
};

const BOOKING_STATUS: Record<ActionStatusName, string> = {
  proposed: "Your booking request is ready for you to review. Nothing has been sent yet: use Approve or Reject on the booking card.",
  approving: "Your booking request is being sent now. The booking card shows its current status.",
  succeeded: "Your booking request was sent. The station owner still needs to confirm it; the booking card shows its current status.",
  outcome_unknown: "I'm still checking whether your booking request went through. The booking card shows the result as soon as it's known.",
  stale: "This booking request is out of date: something changed before it was sent, so nothing was requested. The booking card says what changed.",
  failed_before_create: "Your booking request wasn't sent, so nothing was requested. The booking card says why.",
  rejected: "You rejected this booking request. Nothing was sent to the station.",
  expired: "This booking request expired before you approved it. Nothing was sent to the station.",
  cancelled: "This booking request was cancelled. Nothing new will be sent.",
  superseded: "A newer booking request replaced this one. Nothing was sent for it.",
};

const WALK_IN_STATUS: Record<ActionStatusName, string> = {
  proposed: "Your walk-in request is ready for you to review. Nothing has been sent to the station yet: use Approve or Reject on the walk-in card.",
  approving: "Your walk-in request is being sent to the station now. The walk-in card shows its current status.",
  succeeded:
    "Your walk-in request was sent to the station. It is only a request: the owner still has to accept it and choose the charger, and sending it doesn't start charging. The walk-in card on the map shows its current status.",
  outcome_unknown: "I'm still checking whether your walk-in request went through. The walk-in card shows the result as soon as it's known.",
  stale: "This walk-in request is out of date: the car, the station or its price changed before it was sent, so nothing was requested. The walk-in card says what changed.",
  failed_before_create: "Your walk-in request wasn't sent, so nothing was requested. The walk-in card says why.",
  rejected: "You rejected this walk-in request. Nothing was sent to the station.",
  expired: "This walk-in request expired before you approved it. Nothing was sent to the station.",
  cancelled: "This walk-in request was cancelled. Nothing new will be sent.",
  superseded: "A newer walk-in request replaced this one. Nothing was sent for it.",
};

/** A walk-in that succeeded with a status other than "requested": what EV Spot reported then, and where the current status is. */
const walkInReported = (status: string) =>
  `Your walk-in request was sent, and EV Spot reported it as ${WALK_IN_STATUS_LABEL[status] ?? "in progress"} at that time. The walk-in card on the map shows its current status.`;

/** The request's state in fixed wording: kind and real status, plus what EV Spot reported for a walk-in that went through. */
export function statusText(a: ActionSummary): string {
  if (a.kind === "walk_in") {
    if (a.status === "succeeded" && a.walkInStatus && a.walkInStatus !== "requested") return walkInReported(a.walkInStatus);
    return WALK_IN_STATUS[a.status];
  }
  return BOOKING_STATUS[a.status];
}

/** Every fixed line this module can produce, for the grounding audit. */
export function allActionWording(): string[] {
  return [
    ...Object.values(WALK_IN_TEMPLATES),
    ...Object.values(BOOKING_STATUS),
    ...Object.values(WALK_IN_STATUS),
    ...Object.keys(WALK_IN_STATUS_LABEL)
      .filter((s) => s !== "requested")
      .map(walkInReported),
    walkInReported("something_else"),
  ];
}

/* ---------- questions about a request's state ---------- */

const REQUEST_NOUN =
  /\b(?:my|the|that|this|last|latest)\s+(?:(?:walk[- ]?in|booking)(?!\s+(?:fees?|slots?|charges?|amount|price|prices|time|times|history|options?))(?:\s+(?:request|action|proposal))?|request|proposal)\b/i;
const STATUS_QUESTION =
  /\b(?:status|what happened|what(?:'s| is) happening|any (?:update|news)|update on|went through|go through|gone through|did (?:it|that|the|my)|has (?:it|that|the|my)|have (?:you|i) (?:sent|booked)|is (?:it|that|the|my) (?:done|sent|accepted|expired|pending|ready|rejected|cancelled|canceled|stuck)|where (?:is|are)|how(?:'s| is) (?:it|that|the|my))\b/i;

/**
 * Whether the message asks how the driver's request is going ("what happened to my walk-in request?", "did my booking go
 * through?"). Deterministic and read-only: the answer is the request's state in fixed wording. A question about how things
 * work, or one that asks to do something ("can I cancel my walk-in?"), is not one and goes on to the normal handling.
 */
export function isActionStatusQuestion(text: string): boolean {
  return REQUEST_NOUN.test(text) && STATUS_QUESTION.test(text);
}
