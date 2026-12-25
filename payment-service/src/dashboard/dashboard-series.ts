import type { DailyTotal } from "../payments/infrastructure/persistence/payment-figures.repository";
import type { DashboardPeriod, DashboardSeriesPointDto } from "./dto/admin-dashboard.dto";

const TIME_ZONE = "Asia/Kolkata";
/** Points shown per period: the last 30 days, the last 12 weeks, the last 12 months. */
export const SERIES_LENGTH: Record<DashboardPeriod, number> = { day: 30, week: 12, month: 12 };

/** A calendar day in India (YYYY-MM-DD) for an instant. */
export function dayKeyOf(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** The day `n` days after `key` (negative for before). Calendar arithmetic only: no time zone involved. */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The Monday that starts the week a day falls in. */
export function weekStartOf(key: string): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(key, -weekday);
}

/** The first day of the month a day falls in. */
export const monthStartOf = (key: string): string => `${key.slice(0, 7)}-01`;

const bucketStartOf = (key: string, period: DashboardPeriod): string => (period === "day" ? key : period === "week" ? weekStartOf(key) : monthStartOf(key));

/** The bucket starts of a series, oldest first, ending with the bucket that holds `today`. */
export function seriesStarts(today: string, period: DashboardPeriod): string[] {
  const n = SERIES_LENGTH[period];
  const last = bucketStartOf(today, period);
  if (period === "day") return Array.from({ length: n }, (_, i) => addDays(last, i - (n - 1)));
  if (period === "week") return Array.from({ length: n }, (_, i) => addDays(last, 7 * (i - (n - 1))));
  const [y, m] = last.split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - (n - 1) + i, 1)).toISOString().slice(0, 10));
}

/** One day's figures before they are grouped into buckets. Money here is live money only. */
export interface DailyFigures {
  day: string;
  bookings: number;
  subscriptionRevenuePaise: number;
  commissionRevenuePaise: number;
}

/**
 * Groups daily figures into the buckets of a period. Days outside the series are ignored; a bucket with no activity is a zero.
 * `today` is the Asia/Kolkata day the dashboard is read on.
 */
export function rollUpSeries(daily: DailyFigures[], period: DashboardPeriod, today: string): DashboardSeriesPointDto[] {
  const points = new Map<string, DashboardSeriesPointDto>(seriesStarts(today, period).map((start) => [start, { start, bookings: 0, subscriptionRevenuePaise: 0, commissionRevenuePaise: 0 }]));
  for (const d of daily) {
    const point = points.get(bucketStartOf(d.day, period));
    if (!point) continue;
    point.bookings += d.bookings;
    point.subscriptionRevenuePaise += d.subscriptionRevenuePaise;
    point.commissionRevenuePaise += d.commissionRevenuePaise;
  }
  return [...points.values()];
}

/** Joins the daily booking counts with the live daily revenue, one entry per day that has anything. */
export function dailyFigures(bookings: { day: string; count: number }[], subscription: DailyTotal[], commission: DailyTotal[]): DailyFigures[] {
  const byDay = new Map<string, DailyFigures>();
  const entry = (day: string) => {
    let e = byDay.get(day);
    if (!e) byDay.set(day, (e = { day, bookings: 0, subscriptionRevenuePaise: 0, commissionRevenuePaise: 0 }));
    return e;
  };
  for (const b of bookings) entry(b.day).bookings += b.count;
  for (const s of subscription) if (s.mode === "live") entry(s.day).subscriptionRevenuePaise += s.amountPaise;
  for (const c of commission) if (c.mode === "live") entry(c.day).commissionRevenuePaise += c.amountPaise;
  return [...byDay.values()];
}
