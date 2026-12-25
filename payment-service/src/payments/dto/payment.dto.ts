import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { PAYMENT_MODES, type PaymentMode } from "../domain/payment-mode";
import { PLAN_MODELS, type PlanModel } from "../domain/plan-model";
import { PAYMENT_KINDS, type PaymentKind, SUBSCRIPTION_PAYMENT_STATUSES, type SubscriptionPaymentStatus } from "../domain/subscription-payment";

/** What a request answers with. Every amount is in paise, like the wallet. */

export class PaymentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty()
  subscriptionId: string;

  @ApiProperty({ enum: PAYMENT_KINDS })
  kind: PaymentKind;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ enum: SUBSCRIPTION_PAYMENT_STATUSES })
  status: SubscriptionPaymentStatus;

  @ApiProperty()
  providerOrderId: string;

  @ApiProperty({ type: String, nullable: true })
  providerPaymentId: string | null;

  @ApiProperty({ enum: PAYMENT_MODES, nullable: true, description: "Null on records made before it was stored" })
  mode: PaymentMode | null;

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

  @ApiPropertyOptional()
  ownerName?: string;

  @ApiPropertyOptional()
  ownerEmail?: string;
}

class PlanPricingDto {
  @ApiProperty()
  planVersion: number;

  @ApiProperty({ type: Number, nullable: true })
  monthlyAmountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  commissionPercent: number | null;
}

/** A subscription as the subscription service describes it. Passed on to the owner as it is. */
export class SubscriptionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty({ enum: PLAN_MODELS })
  model: PlanModel;

  @ApiProperty({ enum: ["pending", "active", "expired", "ended"] })
  status: "pending" | "active" | "expired" | "ended";

  @ApiProperty()
  pricing: PlanPricingDto;

  @ApiProperty({ enum: ["not_required", "unpaid", "paid"] })
  paymentStatus: "not_required" | "unpaid" | "paid";

  @ApiProperty({ enum: ["not_applicable", "scheduled", "due", "lapsed"] })
  renewalStatus: "not_applicable" | "scheduled" | "due" | "lapsed";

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

/** An order opened at the gateway. */
export class PaymentOrderDto {
  @ApiProperty()
  payment: PaymentDto;
}

export class PaidPlanDto {
  @ApiProperty()
  payment: PaymentDto;

  @ApiProperty({ type: SubscriptionDto, nullable: true, description: "Null when it could not be read just now; the payment stands" })
  subscription: SubscriptionDto | null;
}

/** What a gateway result led to. */
export class SettledPaymentDto extends PaidPlanDto {
  @ApiPropertyOptional({ enum: [true], description: "Kept until the gateway's own report confirms the amount" })
  awaitingConfirmation?: true;
}

export class PaymentsDto {
  @ApiProperty({ type: [PaymentDto] })
  payments: PaymentDto[];
}

/** What an owner's plan page shows of paying. For the subscription service. */
export class PaymentViewDto {
  @ApiProperty({ type: PaymentDto, nullable: true })
  openPayment: PaymentDto | null;

  @ApiProperty()
  testPaymentsEnabled: boolean;

  @ApiProperty()
  paymentsConfigured: boolean;
}
