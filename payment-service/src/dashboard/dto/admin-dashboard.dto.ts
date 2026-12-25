import { ApiProperty } from "@nestjs/swagger";
import { PAYMENT_MODES, type PaymentMode } from "../../payments/domain/payment-mode";

/*
 * The admin dashboard, read in one request. Money is in paise. Real money is only what is `live`: simulated and
 * unclassified records are reported apart and never added into platform revenue.
 */

export type DashboardPeriod = "day" | "week" | "month";

/** One bucket of a series. */
export class DashboardSeriesPointDto {
  @ApiProperty({ example: "2026-01-05", description: "The bucket's first day (Asia/Kolkata): a day, the Monday of a week, or the 1st of a month" })
  start: string;

  @ApiProperty()
  bookings: number;

  @ApiProperty({ description: "Live subscription revenue earned in the bucket" })
  subscriptionRevenuePaise: number;

  @ApiProperty({ description: "Live commission earned in the bucket" })
  commissionRevenuePaise: number;
}

export class DashboardPendingDto {
  @ApiProperty()
  count: number;

  @ApiProperty()
  paise: number;
}

export class DashboardBookingDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  driverName: string | null;

  @ApiProperty()
  stationName: string;

  @ApiProperty()
  carLabel: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class DashboardUserDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ["user", "owner"] })
  role: "user" | "owner";

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class DashboardPendingStationDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  code: string;

  @ApiProperty({ type: String, nullable: true })
  ownerName: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

const ACTIVITY_KINDS = ["subscription_payment", "commission", "station_review"] as const;

export class DashboardActivityDto {
  @ApiProperty({ enum: ACTIVITY_KINDS })
  kind: (typeof ACTIVITY_KINDS)[number];

  @ApiProperty({ format: "date-time" })
  at: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  detail: string | null;

  @ApiProperty({ type: Number, nullable: true, description: "Money records only" })
  amountPaise: number | null;

  @ApiProperty({ enum: PAYMENT_MODES, nullable: true, description: "Money records only: how it was recorded" })
  mode: PaymentMode | null;
}

class DashboardMetricsDto {
  @ApiProperty({ description: "Registered drivers" })
  totalUsers: number;

  @ApiProperty({ description: "Registered station owners, whatever their approval status" })
  totalOwners: number;

  @ApiProperty({ description: "Stations an admin has approved" })
  approvedStations: number;

  @ApiProperty({ description: "Every booking ever made, whatever its status" })
  totalBookings: number;

  @ApiProperty({ description: "Bookings charging now plus walk-ins charging now" })
  activeChargingSessions: number;

  @ApiProperty({ description: "Drivers who registered in the last 7 days" })
  newUsersLast7Days: number;
}

class DashboardModeRevenueDto {
  @ApiProperty()
  subscriptionRevenuePaise: number;

  @ApiProperty()
  commissionRevenuePaise: number;
}

class DashboardRevenueDto {
  @ApiProperty({ description: "Real platform revenue: live subscription revenue plus live commission" })
  platformRevenuePaise: number;

  @ApiProperty()
  subscriptionRevenuePaise: number;

  @ApiProperty()
  subscriptionPaymentCount: number;

  @ApiProperty()
  commissionRevenuePaise: number;

  @ApiProperty()
  commissionCount: number;

  @ApiProperty({ description: "Pretend money from development and test payments. Never part of platform revenue" })
  simulated: DashboardModeRevenueDto;

  @ApiProperty({ description: "Records with no payment mode. Never taken as real money" })
  unclassified: DashboardModeRevenueDto;

  @ApiProperty({ description: "Money returned to drivers from their bookings. Not revenue" })
  refundsToDriversPaise: number;

  @ApiProperty({ description: "Their payments go to station owners, not to the platform, so they are not revenue" })
  completedChargingSessions: number;
}

class DashboardOwedDto {
  @ApiProperty({ description: "Energy drivers still have to pay for (sessions awaiting payment)" })
  driverEnergyDue: DashboardPendingDto;

  @ApiProperty({ description: "Owner payouts not yet credited" })
  ownerPayouts: DashboardPendingDto;

  @ApiProperty({ description: "Refunds owed to drivers and not yet returned" })
  driverRefunds: DashboardPendingDto;
}

class DashboardSeriesDto implements Record<DashboardPeriod, DashboardSeriesPointDto[]> {
  @ApiProperty({ type: [DashboardSeriesPointDto], description: "The last 30 days" })
  day: DashboardSeriesPointDto[];

  @ApiProperty({ type: [DashboardSeriesPointDto], description: "The last 12 weeks" })
  week: DashboardSeriesPointDto[];

  @ApiProperty({ type: [DashboardSeriesPointDto], description: "The last 12 months" })
  month: DashboardSeriesPointDto[];
}

class DashboardRecentDto {
  @ApiProperty({ type: [DashboardBookingDto] })
  bookings: DashboardBookingDto[];

  @ApiProperty({ type: [DashboardUserDto] })
  users: DashboardUserDto[];

  @ApiProperty({ type: [DashboardPendingStationDto] })
  pendingStations: DashboardPendingStationDto[];

  @ApiProperty({ type: [DashboardActivityDto] })
  activities: DashboardActivityDto[];
}

export class AdminDashboardDto {
  @ApiProperty({ format: "date-time" })
  generatedAt: string;

  @ApiProperty()
  metrics: DashboardMetricsDto;

  @ApiProperty()
  revenue: DashboardRevenueDto;

  @ApiProperty()
  pending: DashboardOwedDto;

  @ApiProperty()
  activity: DashboardSeriesDto;

  @ApiProperty()
  recent: DashboardRecentDto;
}
