import { IST_DATE_TIME } from "../../../booking/constants/format";

/*
 * Display formatting only. Nothing here works a value out: it writes down what the server sent. Rounding a distance to one
 * decimal or writing paise as rupees changes how a value looks, not what it is.
 */

const km = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const kw = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

export const formatKm = (value: number): string => `${km.format(value)} km`;
export const formatPowerKw = (value: number): string => `${kw.format(value)} kW`;
/** The tariff is sent in paise per kWh; it is shown in rupees, the way the rest of EV Spot shows it. */
export const formatTariff = (paisePerKwh: number): string => `₹${(paisePerKwh / 100).toFixed(2)}/kWh`;
export const formatMinutes = (value: number): string => `${Math.round(value)} min`;

/** A moment in India time with its zone named, like the rest of EV Spot ("10 Dec 2026, 04:30 pm IST"). */
export const formatChecked = (iso: string): string => `${new Date(iso).toLocaleString("en-IN", IST_DATE_TIME)} IST`;

/** Whether a time zone name is one this browser knows. A bad one must not crash a card. */
const knownZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-IN", { timeZone });
    return true;
  } catch {
    return false;
  }
};

/** The zone the slot times are written in: the card's own, or UTC (named as such) when the browser does not know it. */
export const slotZone = (timeZone: string): string => (knownZone(timeZone) ? timeZone : "UTC");

/** A slot's clock time in the card's own zone, never the browser's. */
export const formatSlotTime = (iso: string, timeZone: string): string => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: slotZone(timeZone) });

/** The card's calendar day (YYYY-MM-DD, already a day in the card's zone) as words. Built from the date parts so no zone can shift it. */
export function formatSlotDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
