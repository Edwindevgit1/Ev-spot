import type { DashboardPeriod } from "../../types/dashboard.types";

const TIME_ZONE = "Asia/Kolkata";

export const formatCount = (n: number) => n.toLocaleString("en-IN");

/** The label of a series bucket: a day, the week it starts, or the month. `start` is YYYY-MM-DD in India time. */
export function bucketLabel(start: string, period: DashboardPeriod): string {
  const at = new Date(`${start}T00:00:00+05:30`);
  if (period === "month") return at.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: TIME_ZONE });
  const day = at.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: TIME_ZONE });
  return period === "week" ? `Week of ${day}` : day;
}

/** A moment shown in the recent lists, in India time. */
export const formatWhen = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });

export const PERIOD_NAME: Record<DashboardPeriod, string> = { day: "the last 30 days", week: "the last 12 weeks", month: "the last 12 months" };
