/** Formatting of server-provided values for replies. Formats only; never computes a fact. */

export const rupeesPerKwh = (paise: number): string => `₹${(paise / 100).toFixed(2)}/kWh`;
export const km = (value: number): string => `${value} km`;
export const kw = (value: number): string => `${value} kW`;

/** "6:00 pm": the one way a slot list writes a time, in its heading and in its slots, as the app's cards do. */
export const timeText = (minuteOfDay: number): string => {
  const h = Math.floor(minuteOfDay / 60) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(minuteOfDay % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

/** Minutes after midnight of an instant, in a time zone (the zone name comes with every slot answer). */
export const minuteOfDay = (iso: string, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return part("hour") * 60 + part("minute");
};

/** A slot time as the EV Spot server's time zone shows it. */
export const clock = (iso: string, timeZone: string): string => timeText(minuteOfDay(iso, timeZone));

/** "2026-12-11" -> "Fri 11 Dec 2026". A calendar date, so it is formatted as such, not as an instant. */
export const calendarDay = (ymd: string): string => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(d);
};

/** Text that came from the server but is shown or sent to the model: control characters removed, length capped. */
export const clean = (s: string, max = 80): string => {
  const t = s
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
