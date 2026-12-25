import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { PLAN_MODELS, type PlanModel, RENEWAL_STATUSES, type RenewalStatus, SUBSCRIPTION_STATUSES, type SubscriptionStatus } from "../../constants/plans";

/** What a request answers with. Every amount is in paise, like the wallet. */

/**
 * What a station owner may do. An owner without a live subscription is restricted on all four: stations are kept off
 * the map, drivers cannot book them, the owner cannot accept bookings or start sessions, and payouts are restricted.
 */
export class OwnerAccessDto {
  @ApiProperty()
  receiveBookings: boolean;

  @ApiProperty()
  startSessions: boolean;

  @ApiProperty()
  receivePayouts: boolean;

  @ApiProperty()
  showOnMap: boolean;
}

export class PlanDto {
  @ApiProperty({ enum: PLAN_MODELS })
  model: PlanModel;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ type: Number, nullable: true })
  monthlyAmountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  commissionPercent: number | null;

  @ApiProperty({ description: "Goes up on every price change" })
  version: number;

  @ApiProperty({ type: [String] })
  terms: string[];

  @ApiProperty({ format: "date-time" })
  updatedAt: string;
}

export class PricingDto {
  @ApiProperty()
  planVersion: number;

  @ApiProperty({ type: Number, nullable: true })
  monthlyAmountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  commissionPercent: number | null;
}

export class SubscriptionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty({ enum: PLAN_MODELS })
  model: PlanModel;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty({ type: PricingDto, description: "The price the owner agreed to" })
  pricing: PricingDto;

  @ApiProperty({ enum: ["not_required", "unpaid", "paid"] })
  paymentStatus: "not_required" | "unpaid" | "paid";

  @ApiProperty({ enum: RENEWAL_STATUSES })
  renewalStatus: RenewalStatus;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  startDate: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  expiryDate: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  agreementAcceptedAt: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true, description: "Set when a fixed plan was cancelled: it runs to the end of its paid month and does not renew" })
  cancelledAt: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  endedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  endedReason: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

/** A plan payment as the payment service describes it. */
export class PaymentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty()
  subscriptionId: string;

  @ApiProperty({ enum: ["initial", "renewal"] })
  kind: "initial" | "renewal";

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ enum: ["created", "paid", "failed"] })
  status: "created" | "paid" | "failed";

  @ApiProperty()
  providerOrderId: string;

  @ApiProperty({ type: String, nullable: true })
  providerPaymentId: string | null;

  @ApiProperty({ type: String, enum: ["simulated", "live"], nullable: true })
  mode: "simulated" | "live" | null;

  @ApiProperty({ type: String, nullable: true })
  failureReason: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  paidAt: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  periodStart: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  periodEnd: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class SwitchRuleDto {
  @ApiProperty()
  allowed: boolean;

  @ApiPropertyOptional({ description: "Why not, when it is not allowed" })
  reason?: string;
}

export class SwitchingDto implements Record<PlanModel, SwitchRuleDto> {
  @ApiProperty({ type: SwitchRuleDto })
  fixed: SwitchRuleDto;

  @ApiProperty({ type: SwitchRuleDto })
  commission: SwitchRuleDto;
}

export class CurrentSubscriptionDto {
  @ApiProperty({ type: OwnerAccessDto, description: "What the owner can do right now. Restricted unless the owner has a live subscription" })
  access: OwnerAccessDto;

  @ApiProperty({ type: SubscriptionDto, nullable: true })
  active: SubscriptionDto | null;

  @ApiProperty({ type: SubscriptionDto, nullable: true })
  pending: SubscriptionDto | null;

  @ApiProperty({ type: PaymentDto, nullable: true, description: "The unpaid payment of a pending fixed selection, or of an open renewal" })
  openPayment: PaymentDto | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  nextRenewalDate: string | null;

  @ApiProperty()
  canRenew: boolean;

  @ApiProperty({ type: SwitchingDto, description: "Which plans the owner may move to now" })
  switching: SwitchingDto;

  @ApiProperty({ description: "True while payments are simulated: the owner can complete or fail a payment without a real gateway" })
  testPaymentsEnabled: boolean;

  @ApiProperty()
  paymentsConfigured: boolean;
}

export class OwnerPlansDto {
  @ApiProperty({ type: [PlanDto], description: "Only enabled, priced plans" })
  plans: PlanDto[];

  @ApiProperty({ type: CurrentSubscriptionDto })
  current: CurrentSubscriptionDto;
}

export class HistoryDto {
  @ApiProperty({ type: [SubscriptionDto] })
  subscriptions: SubscriptionDto[];

  @ApiProperty({ type: [PaymentDto] })
  payments: PaymentDto[];
}

/** One subscription, as the owner's changes answer. */
export class ChangedSubscriptionDto {
  @ApiProperty({ type: SubscriptionDto })
  subscription: SubscriptionDto;
}

export class PlansDto {
  @ApiProperty({ type: [PlanDto] })
  plans: PlanDto[];
}

export class ChangedPlanDto {
  @ApiProperty({ type: PlanDto })
  plan: PlanDto;
}

export class AdminOwnerSubscriptionDto {
  @ApiProperty()
  ownerId: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  blocked: boolean;

  @ApiProperty({ type: String, nullable: true })
  ownerStatus: string | null;

  @ApiProperty({ type: SubscriptionDto, nullable: true })
  subscription: SubscriptionDto | null;
}

export class AdminOwnersDto {
  @ApiProperty({ type: [AdminOwnerSubscriptionDto] })
  owners: AdminOwnerSubscriptionDto[];
}

/** How one station owner stands with EV Spot, as the admin sees it on a station. */
export class AdminOwnerStandingDto {
  @ApiProperty()
  ownerId: string;

  @ApiProperty({ type: String, nullable: true })
  ownerStatus: string | null;

  @ApiProperty()
  blocked: boolean;

  @ApiProperty({ type: SubscriptionDto, nullable: true })
  subscription: SubscriptionDto | null;

  @ApiProperty({ type: OwnerAccessDto, description: "Whether the owner can operate now: stations on the map, bookings, sessions and payouts" })
  access: OwnerAccessDto;
}

export class OwnerStandingDto {
  @ApiProperty({ type: AdminOwnerStandingDto })
  standing: AdminOwnerStandingDto;
}

export class SubscriptionCountsDto {
  @ApiProperty({ description: "Without cancelled fixed plans, which still run to their month end and are counted under `cancelled`" })
  active: number;

  @ApiProperty()
  pending: number;

  @ApiProperty()
  expired: number;

  @ApiProperty()
  ended: number;

  @ApiProperty()
  cancelled: number;
}

export class ModelCountsDto {
  @ApiProperty()
  fixed: number;

  @ApiProperty()
  commission: number;
}

export class SubscriptionSummaryDto {
  @ApiProperty({ type: SubscriptionCountsDto })
  counts: SubscriptionCountsDto;

  @ApiProperty({ type: ModelCountsDto })
  byModel: ModelCountsDto;

  @ApiProperty({ description: "Real money only: revenue lines of live payments" })
  fixedRevenuePaise: number;

  @ApiProperty()
  fixedPaymentCount: number;

  @ApiProperty({ description: "Pretend money. Not part of fixedRevenuePaise" })
  simulatedRevenuePaise: number;

  @ApiProperty({ description: "Lines from before the mode was stored. Not part of fixedRevenuePaise" })
  unclassifiedRevenuePaise: number;

  @ApiProperty({ description: "Real money only, as the next two" })
  commissionEarnedPaise: number;

  @ApiProperty()
  commissionGrossPaise: number;

  @ApiProperty()
  commissionCount: number;

  @ApiProperty({ description: "Pretend commission. Not part of the three figures above" })
  simulatedCommissionPaise: number;

  @ApiProperty({ description: "Commission from before the mode was stored. Not part of them either" })
  unclassifiedCommissionPaise: number;
}
