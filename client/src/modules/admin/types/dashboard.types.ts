/*
 * What the server sends the admin dashboard (server: modules/admin/dtos/adminDashboard.dto.ts). Money is in paise. Only the
 * `platformRevenuePaise` and the live figures are real money; simulated and unclassified amounts are shown apart.
 */

export type DashboardPeriod = "day" | "week" | "month";
export type PaymentMode = "live" | "simulated";

export interface DashboardSeriesPoint {
  /** The bucket's first day, YYYY-MM-DD (India time): a day, the Monday of a week, or the 1st of a month. */
  start: string;
  bookings: number;
  subscriptionRevenuePaise: number;
  commissionRevenuePaise: number;
}

export interface DashboardPending {
  count: number;
  paise: number;
}

export interface DashboardRecentBooking {
  id: string;
  driverName: string | null;
  stationName: string;
  carLabel: string;
  status: string;
  amountPaise: number;
  createdAt: string;
}

export interface DashboardRecentUser {
  id: string;
  name: string;
  role: "user" | "owner";
  createdAt: string;
}

export interface DashboardPendingStation {
  id: string;
  name: string;
  code: string;
  ownerName: string | null;
  createdAt: string;
}

export interface DashboardActivity {
  kind: "subscription_payment" | "commission" | "station_review";
  at: string;
  title: string;
  detail: string | null;
  amountPaise: number | null;
  mode: PaymentMode | null;
}

export interface AdminDashboard {
  generatedAt: string;
  metrics: {
    totalUsers: number;
    totalOwners: number;
    approvedStations: number;
    totalBookings: number;
    activeChargingSessions: number;
    newUsersLast7Days: number;
  };
  revenue: {
    platformRevenuePaise: number;
    subscriptionRevenuePaise: number;
    subscriptionPaymentCount: number;
    commissionRevenuePaise: number;
    commissionCount: number;
    simulated: { subscriptionRevenuePaise: number; commissionRevenuePaise: number };
    unclassified: { subscriptionRevenuePaise: number; commissionRevenuePaise: number };
    refundsToDriversPaise: number;
    completedChargingSessions: number;
  };
  pending: {
    driverEnergyDue: DashboardPending;
    ownerPayouts: DashboardPending;
    driverRefunds: DashboardPending;
  };
  activity: Record<DashboardPeriod, DashboardSeriesPoint[]>;
  recent: {
    bookings: DashboardRecentBooking[];
    users: DashboardRecentUser[];
    pendingStations: DashboardPendingStation[];
    activities: DashboardActivity[];
  };
}
