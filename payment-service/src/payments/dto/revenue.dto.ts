import { ApiProperty } from "@nestjs/swagger";
import { PAYMENT_MODES, type PaymentMode } from "../domain/payment-mode";
import { PLAN_MODELS, type PlanModel } from "../domain/plan-model";
import { PAYMENT_KINDS, type PaymentKind } from "../domain/subscription-payment";

/** One paid subscription payment, as the platform's revenue. */
export class RevenueEntryDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  paymentId: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty({ type: String, nullable: true })
  ownerName: string | null;

  @ApiProperty({ type: String, nullable: true })
  ownerEmail: string | null;

  @ApiProperty({ enum: PLAN_MODELS })
  planType: PlanModel;

  @ApiProperty({ enum: PAYMENT_KINDS })
  kind: PaymentKind;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ enum: PAYMENT_MODES, nullable: true })
  mode: PaymentMode | null;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class MoneyTotalDto {
  @ApiProperty()
  totalPaise: number;

  @ApiProperty()
  count: number;
}

/** A paid payment that has no revenue line, so it is in none of the revenue totals. */
export class MissingRevenueDto {
  @ApiProperty()
  paymentId: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty({ type: String, nullable: true })
  ownerName: string | null;

  @ApiProperty({ enum: PAYMENT_KINDS })
  kind: PaymentKind;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ enum: PAYMENT_MODES, nullable: true })
  mode: PaymentMode | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  paidAt: string | null;
}

export class MissingRevenuesDto extends MoneyTotalDto {
  @ApiProperty({ type: [MissingRevenueDto] })
  payments: MissingRevenueDto[];
}

export class RevenueDto {
  @ApiProperty({ description: "Real money collected from subscription payments: live lines only" })
  balancePaise: number;

  @ApiProperty()
  count: number;

  @ApiProperty()
  simulated: MoneyTotalDto;

  @ApiProperty({ description: "Lines from before the mode was stored. Not counted as real" })
  unclassified: MoneyTotalDto;

  @ApiProperty({ type: [RevenueEntryDto] })
  entries: RevenueEntryDto[];

  @ApiProperty()
  missing: MissingRevenuesDto;
}
