/**
 * The pending-action state machine (Phase 5 plan, section 7). Pure: no I/O. The repository only ever moves an action
 * along an edge listed here, and every move is a conditional update on the `from` state, so two requests cannot both move it.
 *
 *  proposed ──▶ approving ──▶ succeeded | stale | failed_before_create | outcome_unknown
 *     │             └──▶ proposed            (EV Spot said 401: the claim is given back, nothing was sent)
 *     └──▶ rejected | expired | superseded | cancelled
 *  outcome_unknown ──▶ succeeded | failed_before_create   (reconciled against EV Spot)
 *
 * Everything else is terminal. A driver who wants to try again makes a new proposal; an old one is never retried.
 */
export const ACTION_STATUSES = ["proposed", "approving", "succeeded", "rejected", "expired", "superseded", "stale", "failed_before_create", "outcome_unknown", "cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

/**
 * What an action asks for. Every kind runs through the one machine above, the one collection and the one live-action slot per
 * conversation: a kind adds its own params and result shapes (rules/actionKinds.ts), never states or transitions of its own.
 * Booking is Phase 5; walk_in is Phase 6. Payment kinds are out of scope.
 */
export const ACTION_KINDS = ["booking", "walk_in"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

const EDGES: Record<ActionStatus, readonly ActionStatus[]> = {
  proposed: ["approving", "rejected", "expired", "superseded", "cancelled"],
  approving: ["succeeded", "stale", "failed_before_create", "outcome_unknown", "proposed"],
  outcome_unknown: ["succeeded", "failed_before_create"],
  succeeded: [],
  rejected: [],
  expired: [],
  superseded: [],
  stale: [],
  failed_before_create: [],
  cancelled: [],
};

/** States in which an action still holds its conversation's one live slot. */
export const LIVE_STATUSES: readonly ActionStatus[] = ["proposed", "approving", "outcome_unknown"];
/** States in which the booking or walk-in may already exist or be on its way: the conversation must not be deleted under them. */
export const BLOCKING_STATUSES: readonly ActionStatus[] = ["approving", "outcome_unknown"];

export const isLive = (s: ActionStatus): boolean => LIVE_STATUSES.includes(s);
export const isTerminal = (s: ActionStatus): boolean => EDGES[s].length === 0;
export const canTransition = (from: ActionStatus, to: ActionStatus): boolean => EDGES[from].includes(to);
/** The states an action may be in for it to move to `to`. */
export const sourcesOf = (to: ActionStatus): ActionStatus[] => ACTION_STATUSES.filter((s) => canTransition(s, to));

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: ActionStatus,
    readonly to: ActionStatus,
  ) {
    super(`Illegal action transition ${from} -> ${to}`);
  }
}

/** Throws unless `from -> to` is an edge of the machine. */
export function assertTransition(from: ActionStatus, to: ActionStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}
