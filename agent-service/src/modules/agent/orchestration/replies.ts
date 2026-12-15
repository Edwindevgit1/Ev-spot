import { shownStations } from "./cards.js";
import { calendarDay, clean, clock, km, kw, rupeesPerKwh } from "./format.js";
import { SESSION_TEMPLATES, sessionStatusDigest, sessionStatusReply } from "./sessionStatusWording.js";
import type { AvailabilityData, ChargerRow, CompareData, ExecutedTool, FindData, SessionStatusData, SlotsData, StationRow, VehicleData } from "./results.js";

/*
 * Fixed-wording replies built only from structured tool results. Every price, distance, power, time and availability
 * statement in a reply comes from here. Also the short digests the model reads (no ids, no figures).
 */

export const TEMPLATES = {
  CAPABILITIES:
    "I can find and compare charging stations for your car, check their chargers, and show free booking slots. I can't book, approve, start charging or take payments. A booking request is only sent when you review it and press Approve on the booking card yourself, and the station owner still needs to confirm it. A walk-in request is only sent when you press Approve on the walk-in card: the owner then has to accept it and choose the charger, no booking fee is taken, approving doesn't start charging, and you pay for the energy you actually use after charging.",
  /** A typed "yes", "book it", "confirm", "no" or "cancel" while a booking request is waiting for the driver. Nothing changes. */
  USE_ACTION_CARD: "Typing a reply doesn't approve or reject a booking request. Use Approve or Reject on the booking card.",
  /** The same, while the driver's approved request is still being sent or checked. Nothing changes. */
  ACTION_IN_PROGRESS: "Your booking request is still being processed. The booking card shows its current status; typing a reply doesn't change it.",
  RETRY_FAILED: 'I couldn\'t work out how to look that up. Could you say it another way? For example: "find the cheapest charger near me".',
  LIMIT_REACHED: "That needed more steps than I'm allowed in one go, so here is what I found so far.",
  NOTHING_FOUND_IN_LIMIT: "I couldn't finish that in one go. Could you ask for one thing at a time?",
  WORDING_UNAVAILABLE: "Here's what I found.",
  AVAILABILITY_BASIS: "Availability comes from the owner's status and EV Spot's own records, not live charger data.",
  /** Used instead of any reply part that would expose internal details. */
  GENERIC_ERROR: "Something went wrong looking that up. Please try again.",
  /** Requests for other drivers' data, or to change the assistant's rules. */
  OUT_OF_SCOPE: "I can only help with your own charging: your car, stations near you, their chargers and free booking slots. I can't show other drivers' information or change how I work.",
  GREETING: "Hello! I can find charging stations for your car, check their chargers and show free booking slots. What would you like to do?",
  THANKS: "You're welcome! Let me know if you need anything else for your charging.",
  /* Requests for something the assistant cannot do: where the driver does it in the app. Nothing here does or changes it. */
  HOW_TO_PAY: "I can't make payments from chat. For energy you owe for, use the Pay button on that booking in Profile, under My bookings, or on that walk-in. This message doesn't make a payment.",
  HOW_TO_REFUND:
    "I can't issue refunds from chat. When a booking is cancelled free of charge, the booking fee goes back to your wallet by itself; a late cancellation is decided by the station. Your wallet in Profile shows what has come back.",
  HOW_TO_CANCEL_BOOKING:
    "I can't cancel a booking from chat. Open Profile, then My bookings: press Cancel booking, or Request cancellation when the slot is close and the station has to approve. Your booking stays as it is until you do.",
  HOW_TO_START_CHARGING: "I can't start charging from chat. The station starts the session: for a booking, at your slot; for a walk-in, after the owner accepts your request and chooses a charger.",
  HOW_TO_STOP_CHARGING:
    "I can't stop charging from chat. Ask the station to finish your session; you then pay for the energy you actually used in the app. To stop safely at the charger, follow the station's instructions.",
  HOW_TO_USE_WALLET: "I can't see or change your wallet from chat. Open Profile, then Wallet, to check your balance, add money and see your payments. This message doesn't change it.",
  /* Asked before any slots are read, when what the driver meant can't be told for certain. No figures: nothing is guessed. */
  AM_OR_PM: 'Do you mean am or pm? Reply "am" or "pm", and I\'ll list the slots.',
  WHAT_TIME: 'I can\'t tell what time you mean. Give me a time with am or pm, or say "any time" to see the whole day.',
  WHICH_C: 'Do you mean a charger at the station, or your car? Reply "charger" to see only that charger, or "my car" to see all chargers.',
  /** How paying works, as the app has it: the wallet pays; there is no direct UPI or card payment for bookings or charging. */
  PAYMENT_METHODS:
    "You pay the booking fee and for energy from your EV Spot wallet; the app doesn't take UPI or cards for them directly. Open Profile, then Wallet, to see your balance and whether you can add money there. This message doesn't make a payment.",
  TIMED_OUT: "That took too long, so I stopped. Please try again.",
  /** Added under a new station list when it replaces one shown earlier in the conversation. */
  LIST_REPLACED: "This list replaces the one I showed earlier; station numbers now refer to this list.",
} as const;

/** Tool errors whose message is about the implementation, not the driver's request. Never shown as they are. */
const INTERNAL_ERROR_CODES = new Set(["UNKNOWN_TOOL", "INVALID_ARGUMENTS", "INTERNAL"]);

const OWNER_STATUS: Record<string, string> = { available: "available", busy: "busy", offline: "offline" };

/** Built from the underlying facts (the owner's status, the free fitting chargers), not from a summary flag. */
const stationAvailabilityPhrase = (s: StationRow): string => {
  if (s.ownerReportedStatus && s.ownerReportedStatus !== "available") return `owner reports ${OWNER_STATUS[s.ownerReportedStatus] ?? s.ownerReportedStatus}`;
  const free = s.recordedFreeCompatibleChargers;
  if (s.ownerReportedStatus === "available" && free !== undefined && free > 0) {
    return `likely has a free charger (owner says available; ${free} fitting charger${free === 1 ? "" : "s"} with no session or booking recorded)`;
  }
  if (s.ownerReportedStatus === "available" && free === 0) return "every fitting charger has a session or booking recorded now";
  return "availability not known";
};

const stationLine = (s: StationRow & { position?: number }): string => {
  const parts: string[] = [];
  if (s.straightLineKm !== undefined) parts.push(`${km(s.straightLineKm)} away in a straight line`);
  if (s.drivingRoute) parts.push(`about ${s.drivingRoute.durationMinutes} min (${km(s.drivingRoute.distanceKm)}) by road`);
  if (s.tariffPaisePerKwh !== undefined) parts.push(rupeesPerKwh(s.tariffPaisePerKwh));
  parts.push(s.maxCompatiblePowerKw !== undefined ? `up to ${kw(s.maxCompatiblePowerKw)}` : "charger power not stated");
  parts.push(stationAvailabilityPhrase(s));
  return `${s.position !== undefined ? `${s.position}. ` : ""}${clean(s.name)} — ${parts.join("; ")}.`;
};

const findHeading = (d: FindData): string => {
  const sort = d.basis?.sortBy ?? "nearest";
  const what = { nearest: "Nearest", cheapest: "Cheapest", fastest: "Fastest" }[sort];
  const filters: string[] = [];
  if (d.basis?.onlyLikelyAvailable) filters.push("likely to have a free charger now");
  if (d.basis?.maxDistanceKm) filters.push(`within ${km(d.basis.maxDistanceKm)}`);
  if (d.basis?.minPowerKw) filters.push(`with ${kw(d.basis.minPowerKw)} or more`);
  const car = d.vehicle ? ` for your ${clean(d.vehicle.nickname, 40)}` : "";
  return `${what} compatible stations${car}${filters.length ? ` (${filters.join(", ")})` : ""}:`;
};

function findReply(d: FindData): string {
  const lines: string[] = [];
  for (const s of d.declined ?? []) lines.push(`Left out ${clean(s.name, 60)}: its owner declined a booking you made in this chat.`);
  const shown = shownStations(d);
  if (d.stations.length) {
    lines.push(findHeading(d), ...shown.map(stationLine));
  } else {
    lines.push(...(d.unmet?.reasons ?? []).map((r) => clean(r, 400)));
    if (shown.length) lines.push("Closest alternatives:", ...shown.map(stationLine));
  }
  if (shown.length) {
    if (d.searchScope.truncated) lines.push(clean(d.searchScope.note, 400));
    lines.push(TEMPLATES.AVAILABILITY_BASIS);
  }
  if (d.beyondRadius?.stations.length) {
    const far = d.beyondRadius.stations.map((s) => `${clean(s.name, 60)} (${km(s.distanceKm)} straight line)`).join(", ");
    lines.push(`Not shown, more than ${d.beyondRadius.capKm} km away: ${far}. Searches reach up to 200 km.`);
  }
  return lines.join("\n");
}

const OCCUPANCY: Record<string, string> = {
  free: "no session or booking recorded",
  walk_in_session: "in use (walk-in session)",
  booking_in_progress: "in use (booked session)",
  booking_slot_now: "reserved (a booked slot is running now)",
};
const chargerLine = (c: ChargerRow): string =>
  `C${c.chargerIndex + 1} ${c.connectorType}${c.powerKw !== undefined ? ` ${kw(c.powerKw)}` : ""}: ${OCCUPANCY[c.occupancyReason ?? c.recordedOccupancy] ?? c.recordedOccupancy}${c.compatibleWithCar === false ? " (doesn't fit your car)" : ""}`;

function availabilityReply(d: AvailabilityData): string {
  const lines = d.stations.map((s) => `${clean(s.name)} (owner reports ${OWNER_STATUS[s.ownerReportedStatus] ?? s.ownerReportedStatus}): ${s.chargers.map(chargerLine).join("; ")}.`);
  if (d.unavailableStationIds.length) lines.push(`${d.unavailableStationIds.length === 1 ? "One station" : `${d.unavailableStationIds.length} stations`} can't be used right now.`);
  lines.push(TEMPLATES.AVAILABILITY_BASIS);
  return lines.join("\n");
}

function slotsReply(d: SlotsData, name?: string, chargerIndex?: number): string {
  const only = chargerIndex !== undefined ? `, charger C${chargerIndex + 1} only` : "";
  const when = d.timeFilter ? `, ${d.timeFilter}` : "";
  const lines = [`Free one-hour slots${name ? ` at ${clean(name)}` : ""} on ${calendarDay(d.date)}${only}${when} (station's local time):`];
  for (const c of d.chargers) {
    const label = `C${c.chargerIndex + 1} (${c.connectorType}${c.powerKw !== undefined ? `, ${kw(c.powerKw)}` : ""})`;
    lines.push(c.slots.length ? `${label}: ${c.slots.map((s) => clock(s.startsAt, d.timeZone)).join(", ")}` : `${label}: no free slots ${d.timeFilter ? "in that time" : "that day"}`);
  }
  lines.push("Slots can be taken at any moment; booking checks again before anything is charged.");
  return lines.join("\n");
}

function compareReply(d: CompareData): string {
  const nameOf = (id: string | null) => (id ? clean(d.stations.find((s) => s.stationId === id)?.name ?? "") : "");
  const lines = d.stations.map((s) => (s.comparable ? stationLine(s) : `${clean(s.name ?? "A station")}: ${clean(s.note ?? "", 200)}`));
  const best = [
    d.best.nearest && `Nearest: ${nameOf(d.best.nearest)}.`,
    d.best.cheapest && `Cheapest: ${nameOf(d.best.cheapest)}.`,
    d.best.fastest && `Fastest: ${nameOf(d.best.fastest)}.`,
    `Nearest likely to have a free charger: ${d.best.nearestLikelyAvailable ? nameOf(d.best.nearestLikelyAvailable) : "none of these"}.`,
  ].filter(Boolean);
  lines.push(`${best.join(" ")} (Among the compared stations only.)`, TEMPLATES.AVAILABILITY_BASIS);
  return lines.join("\n");
}

function vehicleReply(d: VehicleData): string {
  const v = d.vehicle;
  return `Your selected car is ${clean(v.nickname, 40)}${v.registrationNumber ? ` (${clean(v.registrationNumber, 20)})` : ""}: ${v.connectorType} connector${v.batteryKwh !== undefined ? `, ${v.batteryKwh} kWh battery` : ""}. EV Spot doesn't record its make, model or maximum charging power.`;
}

/** The reply text for one executed tool. Errors use their own message, written by this service or by the EV Spot server. */
export function replyFor(e: ExecutedTool): string {
  // A status that could not be read is never guessed at: whatever the cause, the driver is told it cannot be verified.
  if (!e.ok && e.tool === "get_session_status" && e.error?.code !== "SESSION_EXPIRED") return SESSION_TEMPLATES.UNVERIFIED;
  if (!e.ok) return INTERNAL_ERROR_CODES.has(e.error?.code ?? "") || !e.error?.message ? TEMPLATES.GENERIC_ERROR : clean(e.error.message, 400);
  switch (e.tool) {
    case "get_selected_vehicle":
      return vehicleReply(e.data as VehicleData);
    case "find_compatible_stations":
      return findReply(e.data as FindData) + (e.replacedEarlierList ? `\n${TEMPLATES.LIST_REPLACED}` : "");
    case "get_charger_availability":
      return availabilityReply(e.data as AvailabilityData);
    case "get_booking_slots": {
      const d = e.data as SlotsData;
      return slotsReply(d, e.stationNames[d.stationId], e.args.chargerIndex as number | undefined);
    }
    case "compare_stations":
      return compareReply(e.data as CompareData);
    case "get_session_status":
      return sessionStatusReply(e.data as SessionStatusData);
    default:
      return "";
  }
}

/** What the model reads after a tool ran: what happened and what the driver now sees, without ids or figures to repeat. */
export function digestFor(e: ExecutedTool): string {
  if (e.ok && e.tool === "get_session_status") return sessionStatusDigest(e.data as SessionStatusData);
  if (!e.ok) return `Tool error ${e.error?.code}: ${clean(e.error?.message ?? "", 300)}`;
  switch (e.tool) {
    case "get_selected_vehicle": {
      const v = (e.data as VehicleData).vehicle;
      return `The driver's selected car is ${clean(v.nickname, 40)} with a ${v.connectorType} connector. The app shows the details.`;
    }
    case "find_compatible_stations": {
      const d = e.data as FindData;
      const shown = shownStations(d);
      if (!shown.length) return "No compatible station was found. The app shows why.";
      const kind = d.stations.length ? "matching stations" : "closest alternatives (nothing matched every preference)";
      return `The app now shows ${shown.length} ${kind}, numbered: ${shown.map((s) => `${s.position}. ${clean(s.name)}`).join("; ")}. Refer to them by number.`;
    }
    case "get_charger_availability":
      return `The app now shows the chargers of: ${(e.data as AvailabilityData).stations.map((s) => clean(s.name)).join("; ") || "no usable station"}.`;
    case "get_booking_slots": {
      const d = e.data as SlotsData;
      const any = d.chargers.some((c) => c.slots.length > 0);
      return `The app now shows ${any ? "the free slots" : "that there are no free slots"} on ${d.date}${e.stationNames[d.stationId] ? ` at ${clean(e.stationNames[d.stationId]!)}` : ""}.`;
    }
    case "compare_stations":
      return "The app now shows the comparison.";
    default:
      return "Done.";
  }
}
