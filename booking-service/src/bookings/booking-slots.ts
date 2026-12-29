import { BOOKING_MESSAGES } from "../constants/messages";
import { BOOKING_WINDOW_DAYS, FIRST_SLOT_HOUR, LAST_SLOT_HOUR, MIN_LATE_SLOT_MINUTES, SLOT_MINUTES, SLOT_UTC_OFFSET_MINUTES } from "./booking.constants";

/* When a charger can be booked. All of it is India time, whatever the server's own time zone is. */

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
/**
 * India Standard Time is UTC+05:30 all year: India has no daylight saving time, so one fixed offset is exact. Every slot
 * calculation (booking and listing) goes through this offset and UTC getters, never the server process's local time
 * zone, so the result is the same wherever the server runs. Supporting a zone with DST would need IANA-zone conversion.
 */
const OFFSET_MS = SLOT_UTC_OFFSET_MINUTES * 60_000;
/** The India-time calendar date of this moment, YYYY-MM-DD. */
export const istYmd = (ms: number): string => new Date(ms + OFFSET_MS).toISOString().slice(0, 10);
/** Midnight in India time, as a UTC millisecond, for the day this moment falls on. */
export const istMidnight = (ms: number): number => Math.floor((ms + OFFSET_MS) / DAY_MS) * DAY_MS - OFFSET_MS;
/** "2026-12-24" -> midnight IST that day, as a UTC millisecond. Null for anything that is not a real calendar date. */
export const istDateStart = (ymd: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = Date.UTC(y, mo - 1, d);
  const back = new Date(utc);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return utc - OFFSET_MS;
};

/** Slots start on the hour in India time, between FIRST_SLOT_HOUR and LAST_SLOT_HOUR. */
const isValidSlotStart = (start: Date): boolean => {
  const ist = new Date(start.getTime() + SLOT_UTC_OFFSET_MINUTES * 60_000);
  return ist.getUTCMinutes() === 0 && ist.getUTCSeconds() === 0 && ist.getUTCMilliseconds() === 0 && ist.getUTCHours() >= FIRST_SLOT_HOUR && ist.getUTCHours() <= LAST_SLOT_HOUR;
};

/**
 * Why a slot cannot be booked at this moment, as the message booking gives; null when it can. The one rule for both
 * booking a slot and listing the free ones: with MIN_LATE_SLOT_MINUTES or more of it left, within BOOKING_WINDOW_DAYS, on the hour, within opening hours.
 */
export const slotStartProblem = (startsAt: Date, now: number): string | null => {
  if (startsAt.getTime() + (SLOT_MINUTES - MIN_LATE_SLOT_MINUTES) * 60_000 <= now) return BOOKING_MESSAGES.SLOT_PAST;
  if (startsAt.getTime() > now + BOOKING_WINDOW_DAYS * DAY_MS) return BOOKING_MESSAGES.SLOT_WINDOW;
  if (!isValidSlotStart(startsAt)) {
    const onHour = (startsAt.getTime() + SLOT_UTC_OFFSET_MINUTES * 60_000) % HOUR_MS === 0;
    return onHour ? BOOKING_MESSAGES.SLOT_HOURS : BOOKING_MESSAGES.SLOT_NOT_HOUR;
  }
  return null;
};

/** A moment as the notices write it, such as "Fri, 25 Dec, 04:00 pm". */
export const istText = (d: Date): string => d.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
