import type { WalkInAction } from "../../types";

/* The walk-in card's rules that are not drawing: which view a walk-in request shows. Nothing here decides what is allowed: the status and failure code are the agent service's. */

/** What the card shows, always from the request's own status (and, for a finished one, the server's failure code). */
export type WalkInView = "review" | "processing" | "expired" | "details_changed" | "unavailable" | "already_active" | "succeeded" | "unknown" | "failed" | "rejected" | "superseded" | "cancelled";

/**
 * The card's view. `expired` is the server's own deadline (`expiresAt`) having passed: the client has no limit of its own.
 * A request that succeeded may still carry the failure of an earlier unknown outcome; its status decides, never that field.
 */
export function walkInView(a: WalkInAction, opts: { op?: "approve" | "reject"; expired: boolean }): WalkInView {
  switch (a.status) {
    case "proposed":
      if (opts.op) return "processing";
      return opts.expired ? "expired" : "review";
    case "approving":
      return "processing";
    case "outcome_unknown":
      return "unknown";
    case "succeeded":
      return "succeeded";
    case "expired":
      return "expired";
    case "stale":
      return a.failure?.code === "DETAILS_CHANGED" ? "details_changed" : "unavailable";
    case "failed_before_create":
      return a.failure?.code === "ALREADY_ACTIVE" ? "already_active" : "failed";
    case "rejected":
      return "rejected";
    case "superseded":
      return "superseded";
    case "cancelled":
      return "cancelled";
  }
}

/** What EV Spot records about a charger, in words that never say "available": the same three states as the charger records card. */
export const RECORDED_OCCUPANCY = {
  free: "No session or booking recorded",
  in_use: "Session recorded (in use)",
  reserved: "Booking recorded (reserved)",
} as const;
