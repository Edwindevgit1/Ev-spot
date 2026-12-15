import type { BookingAction } from "../../types";

/* The booking cards' rules that are not drawing: the battery form's check, and which view a booking request's card shows. */

/** The battery levels a new request starts with. Always shown and editable: never sent without the driver pressing Review booking. */
export const DEFAULT_SOC = { current: 20, target: 80 } as const;

/** Why the two levels can't be sent as typed, or null. The agent service and EV Spot check them again. */
export function socProblem(current: string, target: string): string | null {
  const whole = /^\d{1,3}$/;
  if (!whole.test(current.trim()) || !whole.test(target.trim())) return "Enter both battery levels as whole numbers from 0 to 100.";
  const c = Number(current);
  const t = Number(target);
  if (c > 100 || t > 100) return "Battery levels go from 0 to 100.";
  if (t <= c) return "The level to charge to must be above the current level.";
  return null;
}

/** What the card shows: always from the request's own status (and, for a finished one, the server's failure code). */
export type ProposalView =
  "review" | "processing" | "expired" | "slot_taken" | "details_changed" | "insufficient_balance" | "succeeded" | "owner_decided" | "unknown" | "failed" | "rejected" | "superseded" | "cancelled";

/**
 * The card's view. `expired` is the server's own deadline (`expiresAt`) having passed: the client has no limit of its own.
 * A request that succeeded may still carry the failure of an earlier unknown outcome; its status decides, never that field.
 */
export function proposalView(a: BookingAction, opts: { op?: "approve" | "reject"; expired: boolean }): ProposalView {
  switch (a.status) {
    case "proposed":
      if (opts.op) return "processing";
      return opts.expired ? "expired" : "review";
    case "approving":
      return "processing";
    case "outcome_unknown":
      return "unknown";
    case "succeeded":
      // The station rejected or cancelled the booking after it was sent: that decision is what the driver needs to see.
      return a.result?.ownerDecision ? "owner_decided" : "succeeded";
    case "expired":
      return "expired";
    case "stale":
      return a.failure?.code === "SLOT_UNAVAILABLE" ? "slot_taken" : "details_changed";
    case "failed_before_create":
      return a.failure?.code === "INSUFFICIENT_BALANCE" ? "insufficient_balance" : "failed";
    case "rejected":
      return "rejected";
    case "superseded":
      return "superseded";
    case "cancelled":
      return "cancelled";
  }
}
