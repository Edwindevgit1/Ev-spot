import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { COMMISSION_SETTLEMENTS, COMMISSION_STATUSES, type CommissionSettlement, type CommissionStatus } from "../domain/commission-transaction";
import { PAYMENT_MODES, type PaymentMode } from "../domain/payment-mode";

export class CommissionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty({ description: "The booking or walk-in the commission is for" })
  bookingId: string;

  @ApiProperty()
  stationId: string;

  @ApiProperty({ description: "What the driver paid" })
  grossPaise: number;

  @ApiProperty()
  commissionPercent: number;

  @ApiProperty()
  originalCommissionPaise: number;

  @ApiProperty({ description: "Still due after refunds" })
  commissionPaise: number;

  @ApiProperty()
  ownerNetPaise: number;

  @ApiProperty()
  refundedPaise: number;

  @ApiProperty({ enum: COMMISSION_STATUSES })
  status: CommissionStatus;

  @ApiProperty({ enum: COMMISSION_SETTLEMENTS })
  settlement: CommissionSettlement;

  @ApiProperty({ format: "date-time" })
  createdAt: string;

  @ApiPropertyOptional()
  ownerName?: string;

  @ApiPropertyOptional()
  ownerEmail?: string;

  @ApiProperty({ enum: PAYMENT_MODES, nullable: true })
  mode: PaymentMode | null;
}

export class CommissionTotalsDto {
  @ApiProperty()
  grossPaise: number;

  @ApiProperty()
  commissionPaise: number;

  @ApiProperty()
  ownerNetPaise: number;

  @ApiProperty()
  count: number;
}

export class OwnerCommissionsDto {
  @ApiProperty({ type: [CommissionDto] })
  commissions: CommissionDto[];

  @ApiProperty()
  totals: CommissionTotalsDto;
}

export class CommissionsDto {
  @ApiProperty({ type: [CommissionDto] })
  commissions: CommissionDto[];
}
