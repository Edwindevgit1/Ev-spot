import { ownerDecisionOf, ownerReasonOf } from "../../evspot/bookingDecision.js";
import type { EvSpotBooking } from "../../evspot/evspot.api.js";
import { clean } from "./format.js";
import { instantIst } from "./sessionStatusWording.js";

/*
 * Fixed wording for a booking the station turned down after the driver sent it through the agent: rejected, or cancelled by the
 * station. Built only from what EV Spot returned: the station, the time, the owner's own words and the refund. Nothing is booked,
 * changed or refunded here: the notice names the two ways forward and the driver chooses one in chat.
 */

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

export const REJECTION_OPTIONS =
  "You can choose another time at this station: tell me a day and time (for example 'tomorrow evening') and I'll look for free slots. Or you can find another charging station that fits your car: ask me for stations near you.";

/** The notice for a booking the station rejected or cancelled, or null when the driver is not owed one (their own cancellation, or still open). */
export function ownerDecisionNotice(b: EvSpotBooking): string | null {
  const decision = ownerDecisionOf(b);
  if (!decision) return null;
  const when = instantIst(b.startsAt);
  const reference = b.reference ? ` (${clean(b.reference, 24)})` : "";
  const verb = decision === "station_rejected" ? "rejected" : "cancelled";
  const lines = [`The station owner ${verb} your booking at ${clean(b.stationName, 60)}${when ? ` for ${when}` : ""}${reference}.`];
  const reason = clean(ownerReasonOf(b), 300).trim();
  if (reason) lines.push(`Their reason: "${reason}"`);
  if (b.refundedPaise > 0) lines.push(`${rupees(b.refundedPaise)} has been refunded to your wallet.`);
  lines.push(REJECTION_OPTIONS);
  return lines.join("\n");
}
