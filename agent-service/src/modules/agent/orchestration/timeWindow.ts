/*
 * The time of day a driver asks slots for ("after 6 pm", "tomorrow morning", "between 4 and 6"). EV Spot lists a day's free
 * slots; this narrows that list by each slot's start time, in the station's own time zone. Pure functions: no model, no I/O.
 */
import { minuteOfDay, timeText } from "./format.js";
import type { SlotsData } from "./results.js";

/** Minutes after midnight, station time. A slot is kept if it starts at or after `from`, before `to`, and runs over `covers`. */
export interface TimeWindow {
  from?: number;
  to?: number;
  covers?: number;
}

const CLOCK = String.raw`(\d{1,2})(?::(\d{2}))?(?:\s*(a\.?m\.?|p\.?m\.?)(?![a-z]))?`;
/** A number that is something else: a distance, a power, a duration, a count, a percentage, a date. */
const NOT_A_TIME = String.raw`(?![\d:]|\s*(?:%|(?:percent|km|kms|kw|kwh|min|mins|minutes?|hours?|hrs?|days?|stations?|chargers?|rupees?|rs|st|nd|rd|th)\b)|[-/]\d)`;
const NAMED = String.raw`(noon|midday|midnight)`;
const POINT = String.raw`(?:${CLOCK}${NOT_A_TIME}|${NAMED})`;

const RANGE = new RegExp(String.raw`\b(?:between|from)\s+${CLOCK}\s*(?:and|to|-|–)\s*${CLOCK}${NOT_A_TIME}`, "i");
const RANGE_NOT_TIME = /\b(?:between|from)\s+\d+\s*(?:and|to|-|–)\s*\d+(?:\.\d+)?\s*(?:%|(?:percent|km|kms|kw|kwh|rupees?|stations?|chargers?|days?|hours?|minutes?)\b)/gi;
const FROM = new RegExp(String.raw`\b(?:after|from|later\s+than|past|since)\s+${POINT}`, "i");
const ONWARDS = new RegExp(String.raw`\b${CLOCK}\s*(?:onwards?|or\s+later)\b`, "i");
const TO = new RegExp(String.raw`\b(?:before|earlier\s+than|until|till|by)\s+${POINT}`, "i");
const AT = new RegExp(String.raw`\b(at|around|about)\s+${POINT}`, "i");

const PERIODS: Record<string, TimeWindow> = {
  morning: { to: 12 * 60 },
  afternoon: { from: 12 * 60, to: 17 * 60 },
  evening: { from: 17 * 60, to: 21 * 60 },
  night: { from: 20 * 60 },
  tonight: { from: 18 * 60 },
};
/** A part of the day named as one the driver wants, not a greeting ("good morning"). */
const PERIOD =
  /\b(tonight)\b|\b(?:in\s+the|this|today|tomorrow|for\s+the|(?:what|how)\s+about(?:\s+the)?|any(?:thing)?(?:\s+in\s+the)?|only(?:\s+the)?)\s+(morning|afternoon|evening|night)\b|\b(morning|afternoon|evening|night)\s+(?:slots?|ones?|time)\b|^\s*(?:and\s+)?(?:in\s+the\s+)?(morning|afternoon|evening|night)\s*[?.!]*\s*$/i;
/** Asks for the whole day again. */
const WHOLE_DAY = /\b(?:all\s+day|whole\s+day|entire\s+day|full\s+day|any\s*time|all\s+(?:the\s+)?(?:free\s+)?slots|all\s+times)\b/i;
/* Times that depend on the driver's own day, or that are written in a way not read here: the driver is asked, never guessed for. */
const EVENT =
  /\b(?:after|before|around|during|at|by|until|till|from|post)\s+(?:(?:my|the|our)\s+)?(?:work|office|school|college|class(?:es)?|shift|lunch|dinner|breakfast|supper|meeting|gym|a\s+while)\b|\b(?:after|before)\s+(?:that|then)\b(?!\s+(?:station|one|charger))|\b(?:after|before)\s+my\s+(?!booking|car\b|vehicle|battery)\w+|\b(?:after|before|when|once)\s+i(?:'m|\s+am)?\s+(?!book|pay|decide|choose)\w+|\b(?:lunch|dinner|breakfast|office|school)\s*(?:time|hours?)\b|\b(?:after|before|from|by|at|around)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?!\s+(?:station|one|charger|of))|\b(?:half\s+past|quarter\s+(?:past|to)|o'?clock)\b/i;
const LOOSE = /\b(?:later|soon|asap|early|late|right\s+now|in\s+(?:an?|\d+)\s+(?:hours?|minutes?|mins?|bit))\b/i;

export type Meridiem = "am" | "pm";
/** What a message says about the time of day. `unclear`: it names one that can't be told without asking. */
export type TimeReading = TimeWindow | "all" | { unclear: "meridiem" | "vague" } | undefined;
export const isUnclear = (r: TimeReading): r is { unclear: "meridiem" | "vague" } => typeof r === "object" && "unclear" in r;

/** Am or pm as the rest of the message makes it plain ("6 in the evening"), for an hour written without it. */
function saidElsewhere(text: string, hour: number): Meridiem | undefined {
  if (/\bmorning\b/i.test(text)) return hour < 12 ? "am" : undefined;
  if (/\b(?:afternoon|evening)\b/i.test(text)) return "pm";
  return /\b(?:tonight|night)\b/i.test(text) && hour >= 6 && hour < 12 ? "pm" : undefined;
}

/**
 * Minutes after midnight. "unclear": an hour from 1 to 12 with no am or pm, which is never assumed. 13 and over, and a
 * leading zero ("06:00"), are the 24-hour clock. null: not a time at all.
 */
function minutes(text: string, given: Meridiem | undefined, hour?: string, minute?: string, meridiem?: string, named?: string): number | "unclear" | null {
  if (named) return named.toLowerCase() === "midnight" ? 0 : 12 * 60;
  let h = Number(hour);
  const m = Number(minute ?? 0);
  if (!Number.isInteger(h) || h > 23 || m > 59) return null;
  const twelveHour = h >= 1 && h <= 12 && !/^0\d/.test(hour!);
  const half = meridiem?.[0]?.toLowerCase();
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === "p" ? 12 : 0);
  } else if (twelveHour) {
    const said = saidElsewhere(text, h) ?? given;
    if (!said) return "unclear";
    h = (h % 12) + (said === "pm" ? 12 : 0);
  }
  return h * 60 + m;
}

/**
 * What the message says about the time of day. `given` is the driver's answer to "am or pm?". Undefined: it says nothing
 * about it. A time that can't be told for certain is `unclear`, never guessed.
 */
export function timeWindow(text: string, given?: Meridiem): TimeReading {
  let t = text.replace(RANGE_NOT_TIME, " ");
  const w: TimeWindow = {};
  let unclear = false;
  const read = (hour?: string, minute?: string, meridiem?: string, named?: string): number | null => {
    const v = minutes(text, given, hour, minute, meridiem, named);
    if (v === "unclear") unclear = true;
    return v === "unclear" ? null : v;
  };

  const range = RANGE.exec(t);
  if (range) {
    const to = read(range[4], range[5], range[6]);
    // "between 4 and 6 pm": the start takes the end's am or pm, unless that would put it after the end ("11 to 2 pm").
    let from = read(range[1], range[2], range[3] ?? range[6]);
    if (from !== null && to !== null && !range[3] && from >= to) from = read(range[1], range[2], "am");
    if (from !== null && to !== null && from < to) Object.assign(w, { from, to });
    t = t.replace(range[0], " ");
  }
  const onwards = ONWARDS.exec(t);
  const from = onwards ? null : FROM.exec(t);
  const start = onwards ? read(onwards[1], onwards[2], onwards[3]) : from ? read(from[1], from[2], from[3], from[4]) : null;
  if (w.from === undefined && start !== null) w.from = start;
  const to = TO.exec(t);
  const end = to ? read(to[1], to[2], to[3], to[4]) : null;
  if (w.to === undefined && end !== null) w.to = end;

  if (w.from === undefined && w.to === undefined) {
    const at = AT.exec(t);
    const point = at ? read(at[2], at[3], at[4], at[5]) : null;
    if (point !== null) {
      if (at![1]!.toLowerCase() === "at") w.covers = point;
      else Object.assign(w, { from: Math.max(0, point - 60), to: point + 61 });
    }
  }

  if (unclear) return { unclear: "meridiem" };
  if (w.from !== undefined || w.to !== undefined || w.covers !== undefined) return w;
  if (EVENT.test(t)) return { unclear: "vague" };
  const period = PERIOD.exec(t);
  if (period) return { ...PERIODS[(period[1] ?? period[2] ?? period[3] ?? period[4])!.toLowerCase()]! };
  if (WHOLE_DAY.test(t)) return "all";
  return LOOSE.test(t) ? { unclear: "vague" } : undefined;
}

/** The message with its time-of-day words taken out. */
export const withoutTime = (text: string): string =>
  [RANGE, ONWARDS, FROM, TO, AT, EVENT, PERIOD, WHOLE_DAY, LOOSE].reduce((t, re) => t.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), " "), text);

/** How the window is written in a reply and on the card. */
export function windowLabel(w: TimeWindow): string {
  if (w.covers !== undefined) return `covering ${timeText(w.covers)}`;
  if (w.from !== undefined && w.to !== undefined) return `starting from ${timeText(w.from)} and before ${timeText(w.to)}`;
  return w.from !== undefined ? `starting from ${timeText(w.from)}` : `starting before ${timeText(w.to!)}`;
}

/** The same slot list with only the slots inside the window, marked with the window so a reply and a card say so. */
export function withinWindow(data: SlotsData, w: TimeWindow): SlotsData {
  const keep = (s: { startsAt: string; endsAt: string }) => {
    const start = minuteOfDay(s.startsAt, data.timeZone);
    const length = (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 60_000;
    return (w.from === undefined || start >= w.from) && (w.to === undefined || start < w.to) && (w.covers === undefined || (start <= w.covers && w.covers < start + length));
  };
  return { ...data, timeFilter: windowLabel(w), chargers: data.chargers.map((c) => ({ ...c, slots: c.slots.filter(keep) })) };
}
