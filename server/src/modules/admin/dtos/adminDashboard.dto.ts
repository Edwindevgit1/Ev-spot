import type { PaymentMode } from "../../subscription/constants/subscription.constants.js";

/*
 * The admin dashboard, read in one request. Money is in paise. Real money is only what is `live`: simulated and
 * unclassified records are reported apart and never added into platform revenue.
 */

export type DashboardPeriod = "day" | "week" | "month";

/** One bucket of a series. `start` is the bucket's first day (YYYY-MM-DD, Asia/Kolkata): a day, the Monday of a week, or the 1st of a month. */
export interface IDashboardSeriesPointDTO {
  start: string;
  bookings: number;
  /** Live subscription revenue earned in the bucket. */
  subscriptionRevenuePaise: number;
  /** Live commission earned in the bucket. */
  commissionRevenuePaise: number;
}

export interface IDashboardPendingDTO {
  count: number;
  paise: number;
}

export interface IDashboardRecentBookingDTO {
  id: string;
  driverName: string | null;
  stationName: string;
  carLabel: string;
  status: string;
  amountPaise: number;
  createdAt: string;
}

export interface IDashboardRecentUserDTO {
  id: string;
  name: string;
  role: "user" | "owner";
  createdAt: string;
}

export interface IDashboardPendingStationDTO {
  id: string;
  name: string;
  code: string;
  ownerName: string | null;
  createdAt: string;
}

export type DashboardActivityKind = "subscription_payment" | "commission" | "station_review";

export interface IDashboardActivityDTO {
  kind: DashboardActivityKind;
  at: string;
  title: string;
  detail: string | null;
  /** Money records only: the amount and how it was recorded. */
  amountPaise: number | null;
  mode: PaymentMode | null;
}

export interface IAdminDashboardDTO {
  generatedAt: string;
  metrics: {
    /** Registered drivers. */
    totalUsers: number;
    /** Registered station owners, whatever their approval status. */
    totalOwners: number;
    /** Stations an admin has approved. */
    approvedStations: number;
    /** Every booking ever made, whatever its status. */
    totalBookings: number;
    /** Bookings charging now plus walk-ins charging now. */
    activeChargingSessions: number;
    /** Drivers who registered in the last 7 days. */
    newUsersLast7Days: number;
  };
  revenue: {
    /** Real platform revenue: live subscription revenue plus live commission. */
    platformRevenuePaise: number;
    subscriptionRevenuePaise: number;
    subscriptionPaymentCount: number;
    commissionRevenuePaise: number;
    commissionCount: number;
    /** Pretend money from development and test payments. Never part of platform revenue. */
    simulated: { subscriptionRevenuePaise: number; commissionRevenuePaise: number };
    /** Records with no payment mode. Never taken as real money. */
    unclassified: { subscriptionRevenuePaise: number; commissionRevenuePaise: number };
    /** Money returned to drivers from their bookings. Not revenue. */
    refundsToDriversPaise: number;
    /** Completed charging sessions. Their payments go to station owners, not to the platform, so they are not revenue. */
    completedChargingSessions: number;
  };
  pending: {
    /** Energy drivers still have to pay for (sessions awaiting payment). */
    driverEnergyDue: IDashboardPendingDTO;
    /** Owner payouts not yet credited. */
    ownerPayouts: IDashboardPendingDTO;
    /** Refunds owed to drivers and not yet returned. */
    driverRefunds: IDashboardPendingDTO;
  };
  activity: Record<DashboardPeriod, IDashboardSeriesPointDTO[]>;
  recent: {
    bookings: IDashboardRecentBookingDTO[];
    users: IDashboardRecentUserDTO[];
    pendingStations: IDashboardPendingStationDTO[];
    activities: IDashboardActivityDTO[];
  };
}
