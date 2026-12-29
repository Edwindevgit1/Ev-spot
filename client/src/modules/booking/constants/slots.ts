/** Slots are fixed to India time (IST, UTC+05:30). Must match the server's booking constants. */
export const SLOT_UTC_OFFSET_MINUTES = 330;
export const FIRST_SLOT_HOUR = 6;
export const LAST_SLOT_HOUR = 21;
export const BOOKING_WINDOW_DAYS = 14;
/** A running slot can be booked while this much of it is left. Must match the server. */
export const MIN_LATE_SLOT_MINUTES = 15;
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** A moment on the IST clock, as the UTC millisecond it is. */
export const toIst = (ms: number) => ms + SLOT_UTC_OFFSET_MINUTES * 60_000;
/** The UTC millisecond for an IST date (YYYY-MM-DD) at an IST hour. */
export const istMs = (ymd: string, hour = 0): number => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d, hour) - SLOT_UTC_OFFSET_MINUTES * 60_000;
};
/** Today's date in IST, as YYYY-MM-DD. */
export const todayIst = (): string => new Date(toIst(Date.now())).toISOString().slice(0, 10);
/** The date `days` after the given IST date. */
export const addDaysIst = (ymd: string, days: number): string => new Date(toIst(istMs(ymd) + days * DAY_MS)).toISOString().slice(0, 10);
