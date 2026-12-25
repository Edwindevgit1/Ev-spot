import { Injectable } from "@nestjs/common";
import { BookingClient } from "../clients/booking/booking.client";
import { StationClient } from "../clients/station/station.client";
import { UserClient } from "../clients/user/user.client";
import type { PaymentMode } from "../payments/domain/payment-mode";
import { type ModeTotal, PaymentFiguresRepository } from "../payments/infrastructure/persistence/payment-figures.repository";
import { dailyFigures, dayKeyOf, rollUpSeries } from "./dashboard-series";
import type { AdminDashboardDto, DashboardActivityDto, DashboardBookingDto, DashboardPendingStationDto, DashboardPeriod, DashboardSeriesPointDto, DashboardUserDto } from "./dto/admin-dashboard.dto";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the daily figures are read: enough for the longest series, with a margin for the first partial bucket. */
const HISTORY_DAYS = 400;
const RECENT_LIMIT = 5;
const ACTIVITY_LIMIT = 10;
const NEW_USER_WINDOW_DAYS = 7;

/** The amount of one payment mode in a list of per-mode totals (zero when there is none). */
const modeAmount = (rows: ModeTotal[], mode: PaymentMode | null) => {
  const r = rows.find((x) => x.mode === mode);
  return { amountPaise: r?.amountPaise ?? 0, count: r?.count ?? 0 };
};

const PLAN_LABEL: Record<string, string> = { fixed: "Fixed plan", commission: "Commission plan" };
const REVIEW_LABEL: Record<string, string> = { approved: "approved", rejected: "rejected", needs_correction: "sent back for correction" };

/**
 * Figures for the admin dashboard, from the real records only. Plan revenue and commission are this service's own; accounts are
 * the user service's, stations the station service's, bookings and walk-ins the booking service's, and each is asked for its
 * own figures. Money is reported live, simulated and unclassified apart. Nothing here writes.
 */
@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly paymentFiguresRepository: PaymentFiguresRepository,
    private readonly userClient: UserClient,
    private readonly stationClient: StationClient,
    private readonly bookingClient: BookingClient,
  ) {}

  async overview(now: Date = new Date()): Promise<AdminDashboardDto> {
    const since = new Date(now.getTime() - HISTORY_DAYS * DAY_MS);
    const newSince = new Date(now.getTime() - NEW_USER_WINDOW_DAYS * DAY_MS);
    const today = dayKeyOf(now);

    const [accounts, stations, sessions, subscriptionByMode, commissionByMode, dailySubscription, dailyCommission, recentSubscription, recentCommission] = await Promise.all([
      this.userClient.overview(newSince),
      this.stationClient.overview(RECENT_LIMIT),
      this.bookingClient.overview(since, RECENT_LIMIT),
      this.paymentFiguresRepository.revenueByMode(),
      this.paymentFiguresRepository.commissionByMode(),
      this.paymentFiguresRepository.dailyRevenue(since),
      this.paymentFiguresRepository.dailyCommission(since),
      this.paymentFiguresRepository.recentRevenue(RECENT_LIMIT),
      this.paymentFiguresRepository.recentCommissions(RECENT_LIMIT),
    ]);

    const daily = dailyFigures(sessions.daily, dailySubscription, dailyCommission);
    const activity = {
      day: rollUpSeries(daily, "day", today),
      week: rollUpSeries(daily, "week", today),
      month: rollUpSeries(daily, "month", today),
    } satisfies Record<DashboardPeriod, DashboardSeriesPointDto[]>;

    const subLive = modeAmount(subscriptionByMode, "live");
    const comLive = modeAmount(commissionByMode, "live");
    const subSim = modeAmount(subscriptionByMode, "simulated");
    const comSim = modeAmount(commissionByMode, "simulated");
    const subUnclassified = modeAmount(subscriptionByMode, null);
    const comUnclassified = modeAmount(commissionByMode, null);

    const names = await this.userClient.names([
      ...sessions.recent.map((b) => String(b.userId)),
      ...stations.pending.map((s) => String(s.ownerId)),
      ...recentSubscription.map((r) => String(r.ownerId)),
      ...recentCommission.map((c) => String(c.ownerId)),
      ...stations.reviewed.map((s) => String(s.ownerId)),
    ]);
    const nameOf = (id: unknown) => names.get(String(id))?.name ?? null;
    const bookings: DashboardBookingDto[] = sessions.recent.map((b) => ({
      id: String(b._id),
      driverName: nameOf(b.userId),
      stationName: b.stationName,
      carLabel: b.carLabel,
      status: b.status,
      amountPaise: b.amountPaise,
      createdAt: b.createdAt.toISOString(),
    }));
    const users: DashboardUserDto[] = accounts.recent.map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role === "owner" ? "owner" : "user",
      createdAt: u.createdAt,
    }));
    const waitingStations: DashboardPendingStationDto[] = stations.pending.map((s) => ({
      id: String(s._id),
      name: s.name,
      code: s.code,
      ownerName: nameOf(s.ownerId),
      createdAt: s.createdAt.toISOString(),
    }));

    const activities: (DashboardActivityDto & { sortAt: number })[] = [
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
      ...stations.reviewed.map((s) => ({
        kind: "station_review" as const,
        at: s.reviewedAt.toISOString(),
        sortAt: s.reviewedAt.getTime(),
        title: `${s.name} ${REVIEW_LABEL[s.reviewStatus] ?? s.reviewStatus}`,
        detail: s.code,
        amountPaise: null,
        mode: null,
      })),
    ];
    const recentActivities: DashboardActivityDto[] = activities
      .sort((a, b) => b.sortAt - a.sortAt)
      .slice(0, ACTIVITY_LIMIT)
      .map(({ sortAt: _sortAt, ...a }) => a);

    return {
      generatedAt: now.toISOString(),
      metrics: {
        totalUsers: accounts.drivers,
        totalOwners: accounts.owners,
        approvedStations: stations.approved,
        totalBookings: sessions.totalBookings,
        activeChargingSessions: sessions.activeSessions,
        newUsersLast7Days: accounts.newDrivers,
      },
      revenue: {
        platformRevenuePaise: subLive.amountPaise + comLive.amountPaise,
        subscriptionRevenuePaise: subLive.amountPaise,
        subscriptionPaymentCount: subLive.count,
        commissionRevenuePaise: comLive.amountPaise,
        commissionCount: comLive.count,
        simulated: { subscriptionRevenuePaise: subSim.amountPaise, commissionRevenuePaise: comSim.amountPaise },
        unclassified: { subscriptionRevenuePaise: subUnclassified.amountPaise, commissionRevenuePaise: comUnclassified.amountPaise },
        refundsToDriversPaise: sessions.refundedPaise,
        completedChargingSessions: sessions.completedSessions,
      },
      pending: {
        driverEnergyDue: sessions.pendingDriverEnergy,
        ownerPayouts: sessions.pendingOwnerPayouts,
        driverRefunds: sessions.pendingDriverRefunds,
      },
      activity,
      recent: { bookings, users, pendingStations: waitingStations, activities: recentActivities },
    };
  }
}
