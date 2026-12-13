import { clean, clock } from "./format.js";
import type { SessionStatusData, SessionStatusRow } from "./results.js";

/*
 * Fixed wording for the driver's payment and charging status, built only from what EV Spot returned. Rules that hold for every line:
 *   - Payment is "paid" only when EV Spot's payment status is paid. Charging state never says anything about payment, and payment
 *     never says anything about charging.
 *   - Written off never mentions an amount due.
 *   - A value EV Spot did not send is not mentioned as zero: it is said to be unavailable or left out.
 *   - A status, state or source this service does not know is not explained: it is said to be unrecognised.
 *   - An estimate is called an estimate, with its real source: the station's record (entered by the owner) or the driver's own booking
 *     request. Delivered energy is what the owner entered. Nothing is a meter reading or live data.
 */

export const SESSION_TEMPLATES = {
  UNVERIFIED: "I can't verify your current payment or charging status right now, so I won't guess. Please try again shortly, or check the booking or walk-in in the app.",
  NONE_ANY: "I can't see any bookings or walk-in sessions on your account.",
  NONE_BOOKING: "I can't see any bookings on your account.",
  NONE_WALK_IN: "I can't see any walk-in sessions on your account.",
  BASIS: "Payment and charging details come from EV Spot's records and what the owner entered. There is no live charger data. I can only look this up: I can't take payments or control charging.",
  PAYMENT_MISSING: "Energy payment: EV Spot didn't send a payment status, so I can't say.",
  PAYMENT_UNKNOWN: "Energy payment: EV Spot reported a status I don't recognise, so I can't say whether it is paid.",
  CHARGING_MISSING: "Charging: EV Spot didn't send charging details, so I can't say.",
  CHARGING_UNKNOWN: "Charging: I can't tell the state from what EV Spot reported.",
  CHARGING_NOT_STARTED: "Charging hasn't started.",
  CHARGING_NOT_APPLICABLE: "Charging doesn't apply to this session.",
  NO_DELIVERED: "Delivered energy: none recorded yet.",
} as const;

const SESSION_STATUS: Record<string, string> = {
  pending: "waiting for the owner to confirm",
  confirmed: "confirmed by the owner",
  ongoing: "in progress",
  awaiting_payment: "waiting for the energy payment",
  completed: "completed",
  cancelled: "cancelled",
  rejected: "rejected",
  written_off: "closed by EV Spot support (written off)",
  requested: "requested, waiting for the owner",
  accepted: "accepted by the owner",
  charging: "charging recorded as started",
};

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;
const kwh = (n: number): string => `${Number(n.toFixed(2))} kWh`;
const percent = (n: number): string => `${Number(n.toFixed(1))}%`;
/** An instant as EV Spot's India time, "11 Dec, 2:05 pm": the time written as slot lists and cards write it. */
export const instantIst = (iso: string): string | null => {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(t);
  return `${day}, ${clock(iso, "Asia/Kolkata")}`;
};
const at = (iso?: string): string => {
  const t = iso ? instantIst(iso) : null;
  return t ? ` (${t})` : "";
};

export function paymentLine(p: SessionStatusRow["payment"]): string {
  if (!p) return SESSION_TEMPLATES.PAYMENT_MISSING;
  switch (p.status) {
    case "not_due":
      return "Energy payment: nothing is due yet.";
    case "unpaid":
      return `Energy payment: not paid yet, ${rupees(p.amountDuePaise)} due${p.amountBasis === "owner_entered" ? " (based on the energy the owner entered)" : ""}.`;
    case "processing":
      return `Energy payment: being processed. EV Spot hasn't confirmed it as paid yet (${rupees(p.amountDuePaise)} due).`;
    case "paid":
      return `Energy payment: paid, ${rupees(p.amountPaidPaise)}.`;
    case "written_off":
      return `Energy payment: written off, so nothing is due${p.amountWrittenOffPaise !== undefined ? ` (${rupees(p.amountWrittenOffPaise)} was closed)` : ""}. EV Spot support closed it; the reason isn't shown to me.`;
    default:
      return SESSION_TEMPLATES.PAYMENT_UNKNOWN;
  }
}

const levels = (e: { startSocPercent?: number; targetSocPercent?: number }): string => {
  const parts = [e.startSocPercent !== undefined ? `start ${percent(e.startSocPercent)}` : null, e.targetSocPercent !== undefined ? `target ${percent(e.targetSocPercent)}` : null].filter(Boolean);
  return parts.length ? `${parts.join(", ")}; ` : "";
};

export function chargingLines(c: SessionStatusRow["charging"]): string[] {
  if (!c) return [SESSION_TEMPLATES.CHARGING_MISSING];
  const out: string[] = [];
  switch (c.state) {
    case "not_started":
      return [SESSION_TEMPLATES.CHARGING_NOT_STARTED];
    case "not_applicable":
      return [SESSION_TEMPLATES.CHARGING_NOT_APPLICABLE];
    case "charging":
      out.push(`Charging is recorded as started${at(c.startedAt)}. That is the station's record, not a live charger reading.`);
      break;
    case "finished":
      out.push(`Charging is recorded as finished${at(c.finishedAt)}.`);
      break;
    default:
      return [SESSION_TEMPLATES.CHARGING_UNKNOWN];
  }
  // An estimate and delivered energy are read only in the states where EV Spot sends them: a missing one stays missing.
  if (c.estimate) {
    const e = c.estimate;
    if (e.source === "station_reported_estimate") out.push(`Estimate from the station, entered by the owner at the start: ${levels(e)}about ${kwh(e.energyKwh)}. An estimate, not a meter reading.`);
    else if (e.source === "booking_request_estimate")
      out.push(`Estimate from your booking request, not entered by the owner: ${levels(e)}about ${kwh(e.energyKwh)}. An estimate, not a meter reading.`);
    else out.push(`An estimate of about ${kwh(e.energyKwh)} is recorded, but I don't recognise its source, so I can't say where it comes from.`);
  }
  if (c.state === "finished") {
    if (!c.delivered) out.push(SESSION_TEMPLATES.NO_DELIVERED);
    else if (c.delivered.source === "owner_entered") out.push(`Delivered energy: ${kwh(c.delivered.energyKwh)}, as entered by the owner. Not a meter reading.`);
    else out.push(`Delivered energy: ${kwh(c.delivered.energyKwh)} is recorded, but I don't recognise the source, so I can't say who recorded it.`);
  }
  return out;
}

const headline = (s: SessionStatusRow): string => {
  const what = s.kind === "booking" ? `Booking${s.reference ? ` ${clean(s.reference, 24)}` : ""}` : "Walk-in";
  const status = SESSION_STATUS[s.status];
  return `${what} at ${clean(s.stationName, 60)}${status ? `: ${status}` : ""}.`;
};

/** Every session, one block each. Lines are separate so each can be checked on its own. */
export function sessionStatusReply(d: SessionStatusData): string {
  if (d.sessions.length === 0) return `${d.scope === "booking" ? SESSION_TEMPLATES.NONE_BOOKING : d.scope === "walk-in" ? SESSION_TEMPLATES.NONE_WALK_IN : SESSION_TEMPLATES.NONE_ANY}`;
  const lines: string[] = [];
  for (const s of d.sessions) lines.push(headline(s), paymentLine(s.payment), ...chargingLines(s.charging));
  if (d.olderNotShown > 0) lines.push(`${d.olderNotShown} older ${d.olderNotShown === 1 ? "session isn't" : "sessions aren't"} shown.`);
  lines.push(SESSION_TEMPLATES.BASIS);
  return lines.join("\n");
}

/** What the model reads after the tool ran: no figures to repeat. */
export const sessionStatusDigest = (d: SessionStatusData): string =>
  d.sessions.length === 0
    ? "The driver has no sessions of that kind. The app says so."
    : `The app now shows the payment and charging status of ${d.sessions.length} session${d.sessions.length === 1 ? "" : "s"}. Do not state any of it yourself.`;
