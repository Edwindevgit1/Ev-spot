import type { EvSpotBooking } from "./evspot.api.js";

/*
 * Whether the station, not the driver, turned a booking down, and what the station said. EV Spot has no field that says who
 * cancelled a booking: the server writes "Cancelled by the station: <reason>" when the station cancels, and "Cancelled by the driver."
 * when the driver does. This prefix is the only thing that tells them apart, so it is kept here, next to the booking's own type.
 */

/** The note the EV Spot server writes when the station cancels a booking (server booking.service / ownerBooking.service). */
export const STATION_CANCEL_PREFIX = "Cancelled by the station:";

export type OwnerDecision = "station_rejected" | "station_cancelled";

/** The station's decision on a booking, or null when the driver owes nothing: a driver's own cancellation, or a booking still open. */
export function ownerDecisionOf(b: Pick<EvSpotBooking, "status" | "statusNote">): OwnerDecision | null {
  if (b.status === "rejected") return "station_rejected";
  if (b.status === "cancelled" && (b.statusNote ?? "").startsWith(STATION_CANCEL_PREFIX)) return "station_cancelled";
  return null;
}

/** The station's own words for the decision, without the server's prefix. Empty when the station gave none. */
export function ownerReasonOf(b: Pick<EvSpotBooking, "status" | "statusNote">): string {
  const note = b.statusNote ?? "";
  return (ownerDecisionOf(b) === "station_cancelled" ? note.slice(STATION_CANCEL_PREFIX.length) : note).trim();
}
