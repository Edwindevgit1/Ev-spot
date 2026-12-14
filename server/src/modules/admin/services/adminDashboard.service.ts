import type { Types } from "mongoose";
import type {
  IAdminDashboardDTO,
  IDashboardActivityDTO,
  IDashboardPendingStationDTO,
  IDashboardRecentBookingDTO,
  IDashboardRecentUserDTO,
  IDashboardSeriesPointDTO,
  DashboardPeriod,
} from "../dtos/adminDashboard.dto.js";
import type { IAdminDashboardRepository, IDailyTotal, IModeTotal } from "../interfaces/repository/IAdminDashboardRepository.js";
import type { IAdminDashboardService } from "../interfaces/service/IAdminDashboardService.js";
import type { PaymentMode } from "../../subscription/constants/subscription.constants.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = "Asia/Kolkata";
/** Points shown per period: the last 30 days, the last 12 weeks, the last 12 months. */
export const SERIES_LENGTH: Record<DashboardPeriod, number> = { day: 30, week: 12, month: 12 };
/** How far back the daily figures are read: enough for the longest series, with a margin for the first partial bucket. */
const HISTORY_DAYS = 400;
const RECENT_LIMIT = 5;
const ACTIVITY_LIMIT = 10;
const NEW_USER_WINDOW_DAYS = 7;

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
export interface IDailyFigures {
  day: string;
  bookings: number;
  subscriptionRevenuePaise: number;
  commissionRevenuePaise: number;
}

/**
 * Groups daily figures into the buckets of a period. Days outside the series are ignored; a bucket with no activity is a zero.
 * `today` is the Asia/Kolkata day the dashboard is read on.
 */
export function rollUpSeries(daily: IDailyFigures[], period: DashboardPeriod, today: string): IDashboardSeriesPointDTO[] {
  const points = new Map<string, IDashboardSeriesPointDTO>(seriesStarts(today, period).map((start) => [start, { start, bookings: 0, subscriptionRevenuePaise: 0, commissionRevenuePaise: 0 }]));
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
export function dailyFigures(bookings: { day: string; count: number }[], subscription: IDailyTotal[], commission: IDailyTotal[]): IDailyFigures[] {
  const byDay = new Map<string, IDailyFigures>();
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

/** The amount of one payment mode in a list of per-mode totals (zero when there is none). */
const modeAmount = (rows: IModeTotal[], mode: PaymentMode | null) => {
  const r = rows.find((x) => x.mode === mode);
  return { amountPaise: r?.amountPaise ?? 0, count: r?.count ?? 0 };
};

const PLAN_LABEL: Record<string, string> = { fixed: "Fixed plan", commission: "Commission plan" };
const REVIEW_LABEL: Record<string, string> = { approved: "approved", rejected: "rejected", needs_correction: "sent back for correction" };

/** Figures for the admin dashboard, from the real records only. Money is reported live, simulated and unclassified apart. */
export class AdminDashboardService implements IAdminDashboardService {
  constructor(private _repo: IAdminDashboardRepository) {}

  async overview(now: Date = new Date()): Promise<IAdminDashboardDTO> {
    const since = new Date(now.getTime() - HISTORY_DAYS * DAY_MS);
    const newSince = new Date(now.getTime() - NEW_USER_WINDOW_DAYS * DAY_MS);
    const today = dayKeyOf(now);

    const [
      drivers,
      owners,
      approvedStations,
      totalBookings,
      active,
      completed,
      refunds,
      subscriptionByMode,
      commissionByMode,
      newUsers,
      dailyBookings,
      dailySubscription,
      dailyCommission,
      energy,
      payouts,
      driverRefunds,
      recentBookings,
      recentUsers,
      pendingStations,
      recentSubscription,
      recentCommission,
      recentReviews,
    ] = await Promise.all([
      this._repo.countUsers("user"),
      this._repo.countUsers("owner"),
      this._repo.countApprovedStations(),
      this._repo.countBookings(),
      this._repo.countActiveSessions(),
      this._repo.countCompletedSessions(),
      this._repo.sumBookingRefunds(),
      this._repo.subscriptionRevenueByMode(),
      this._repo.commissionByMode(),
      this._repo.countUsersCreatedSince(newSince),
      this._repo.dailyBookingCounts(since),
      this._repo.dailySubscriptionRevenue(since),
      this._repo.dailyCommission(since),
      this._repo.pendingDriverEnergy(),
      this._repo.pendingOwnerPayouts(),
      this._repo.pendingDriverRefunds(),
      this._repo.recentBookings(RECENT_LIMIT),
      this._repo.recentUsers(RECENT_LIMIT),
      this._repo.pendingStations(RECENT_LIMIT),
      this._repo.recentSubscriptionRevenue(RECENT_LIMIT),
      this._repo.recentCommissions(RECENT_LIMIT),
      this._repo.recentStationReviews(RECENT_LIMIT),
    ]);

    const daily = dailyFigures(dailyBookings, dailySubscription, dailyCommission);
    const activity = {
      day: rollUpSeries(daily, "day", today),
      week: rollUpSeries(daily, "week", today),
      month: rollUpSeries(daily, "month", today),
    } satisfies Record<DashboardPeriod, IDashboardSeriesPointDTO[]>;

    const subLive = modeAmount(subscriptionByMode, "live");
    const comLive = modeAmount(commissionByMode, "live");
    const subSim = modeAmount(subscriptionByMode, "simulated");
    const comSim = modeAmount(commissionByMode, "simulated");
    const subUnclassified = modeAmount(subscriptionByMode, null);
    const comUnclassified = modeAmount(commissionByMode, null);

    const names = await this._repo.userNames([
      ...recentBookings.map((b) => b.userId),
      ...pendingStations.map((s) => s.ownerId),
      ...recentSubscription.map((r) => r.ownerId),
      ...recentCommission.map((c) => c.ownerId),
      ...recentReviews.map((s) => s.ownerId),
    ]);
    const nameOf = (id: Types.ObjectId) => names.get(String(id)) ?? null;

    const bookings: IDashboardRecentBookingDTO[] = recentBookings.map((b) => ({
      id: String(b._id),
      driverName: nameOf(b.userId),
      stationName: b.stationName,
      carLabel: b.carLabel,
      status: b.status,
      amountPaise: b.amountPaise,
      createdAt: b.createdAt.toISOString(),
    }));
    const users: IDashboardRecentUserDTO[] = recentUsers.map((u) => ({
      id: String(u._id),
      name: u.name,
      role: u.role === "owner" ? "owner" : "user",
      createdAt: u.createdAt.toISOString(),
    }));
    const waitingStations: IDashboardPendingStationDTO[] = pendingStations.map((s) => ({
      id: String(s._id),
      name: s.name,
      code: s.code,
      ownerName: nameOf(s.ownerId),
      createdAt: s.createdAt.toISOString(),
    }));

    const activities: (IDashboardActivityDTO & { sortAt: number })[] = [
      ...recentSubscription.map((r) => ({
        kind: "subscription_payment" as const,
        at: r.createdAt.toISOString(),
        sortAt: r.createdAt.getTime(),
        title: `${PLAN_LABEL[r.planType] ?? "Subscription"} ${r.kind === "initial" ? "started" : "renewed"}`,
        detail: nameOf(r.ownerId),
        amountPaise: r.amountPaise,
        mode: r.mode ?? null,
      })),
      ...recentCommission.map((c) => ({
        kind: "commission" as const,
        at: c.createdAt.toISOString(),
        sortAt: c.createdAt.getTime(),
        title: "Commission recorded",
        detail: nameOf(c.ownerId),
        amountPaise: c.commissionPaise,
        mode: c.mode ?? null,
      })),
      ...recentReviews.map((s) => ({
        kind: "station_review" as const,
        at: s.reviewedAt.toISOString(),
        sortAt: s.reviewedAt.getTime(),
        title: `${s.name} ${REVIEW_LABEL[s.reviewStatus] ?? s.reviewStatus}`,
        detail: s.code,
        amountPaise: null,
        mode: null,
      })),
    ];
    const recentActivities: IDashboardActivityDTO[] = activities
      .sort((a, b) => b.sortAt - a.sortAt)
      .slice(0, ACTIVITY_LIMIT)
      .map(({ sortAt: _sortAt, ...a }) => a);

    return {
      generatedAt: now.toISOString(),
      metrics: {
        totalUsers: drivers,
        totalOwners: owners,
        approvedStations,
        totalBookings,
        activeChargingSessions: active,
        newUsersLast7Days: newUsers,
      },
      revenue: {
        platformRevenuePaise: subLive.amountPaise + comLive.amountPaise,
        subscriptionRevenuePaise: subLive.amountPaise,
        subscriptionPaymentCount: subLive.count,
        commissionRevenuePaise: comLive.amountPaise,
        commissionCount: comLive.count,
        simulated: { subscriptionRevenuePaise: subSim.amountPaise, commissionRevenuePaise: comSim.amountPaise },
        unclassified: { subscriptionRevenuePaise: subUnclassified.amountPaise, commissionRevenuePaise: comUnclassified.amountPaise },
        refundsToDriversPaise: refunds,
        completedChargingSessions: completed,
      },
      pending: {
        driverEnergyDue: { count: energy.count, paise: energy.paise },
        ownerPayouts: { count: payouts.count, paise: payouts.paise },
        driverRefunds: { count: driverRefunds.count, paise: driverRefunds.paise },
      },
      activity,
      recent: { bookings, users, pendingStations: waitingStations, activities: recentActivities },
    };
  }
}
