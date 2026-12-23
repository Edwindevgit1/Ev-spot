/** Booking dates and times are shown in India time (IST), like the slots themselves. */
export const IST_DAY: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" };
export const IST_TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" };
export const IST_DATE_TIME: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" };

export const istDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", IST_DAY);
export const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", IST_TIME);
export const istDateTime = (iso: string) => new Date(iso).toLocaleString("en-IN", IST_DATE_TIME);
/** The IST calendar day of a moment, as YYYY-MM-DD, for date-range filters. */
export const istDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
