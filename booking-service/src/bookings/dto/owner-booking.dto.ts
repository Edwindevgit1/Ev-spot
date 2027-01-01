import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CorrectionInfoDto } from "../../energy-payments/dto/energy-correction.dto";
import { BOOKING_STATUSES, type BookingStatus, ISSUE_KINDS, type IssueKind, PAYMENT_STATUSES, type PaymentStatus } from "../domain/booking";
import { CancellationDto } from "./booking.dto";

/** One line of the owner's bookings list. */
export class OwnerBookingRowDto {
  @ApiPropertyOptional({ format: "date-time", description: "The slot it had before the driver rescheduled it" })
  rescheduledFrom?: string;

  @ApiProperty()
  id: string;

  @ApiProperty()
  reference: string;

  @ApiProperty()
  customerName: string;

  @ApiProperty()
  carLabel: string;

  @ApiProperty()
  stationId: string;

  @ApiProperty()
  stationName: string;

  @ApiPropertyOptional()
  chargerId?: string;

  @ApiPropertyOptional({ enum: ["AC", "DC"] })
  chargerType?: "AC" | "DC";

  @ApiProperty({ format: "date-time" })
  startsAt: string;

  @ApiProperty({ format: "date-time" })
  endsAt: string;

  @ApiProperty({ type: "integer" })
  amountPaise: number;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  paymentStatus: PaymentStatus;

  @ApiProperty({ enum: BOOKING_STATUSES })
  status: BookingStatus;

  @ApiProperty({ description: "True while the driver's late cancellation request waits for the owner" })
  cancellationRequested: boolean;
}

export class OwnerBookingIssueDto {
  @ApiProperty({ enum: ISSUE_KINDS })
  kind: IssueKind;

  @ApiProperty()
  note: string;

  @ApiProperty({ format: "date-time" })
  reportedAt: string;
}

export class OwnerBookingTimelineDto {
  @ApiPropertyOptional({ format: "date-time" })
  confirmedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  startedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  completedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  rejectedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  cancelledAt?: string;
}

export class OwnerBookingPaymentDto {
  @ApiProperty({ type: "integer", description: "What the driver paid when booking: the booking fee" })
  amountPaise: number;

  @ApiProperty({ type: "integer" })
  bookingFeePaise: number;

  @ApiProperty({ type: "integer", description: "The estimated charging cost, before the energy delivered is known" })
  estimatedCostPaise: number;

  @ApiProperty({ description: "The station's price per kWh for this booking, in paise" })
  tariffPaisePerKwh: number;

  @ApiPropertyOptional({ description: "What was used and its price, charged to the driver after charging. Set once the session is completed." })
  consumedKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  consumedPaise?: number;

  @ApiPropertyOptional({ type: "integer", description: "What the driver still has to pay for the energy. Set while the booking is awaiting payment." })
  energyDuePaise?: number;

  @ApiPropertyOptional()
  energyPaymentTransactionId?: string;

  @ApiProperty()
  method: string;

  @ApiPropertyOptional()
  transactionId?: string;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  status: PaymentStatus;

  @ApiProperty({ enum: ["none", "partial", "full"] })
  refundStatus: "none" | "partial" | "full";

  @ApiProperty({ type: "integer" })
  refundedPaise: number;

  @ApiPropertyOptional()
  refundTransactionId?: string;

  @ApiPropertyOptional({ type: "integer", description: "What the station earned from this booking" })
  ownerEarnedPaise?: number;
}

export class OwnerBookingSlotDto {
  @ApiProperty()
  stationId: string;

  @ApiProperty()
  stationName: string;

  @ApiPropertyOptional()
  stationCode?: string;

  @ApiPropertyOptional()
  chargerId?: string;

  @ApiPropertyOptional({ enum: ["AC", "DC"] })
  chargerType?: "AC" | "DC";

  @ApiPropertyOptional()
  chargerConnector?: string;

  @ApiPropertyOptional()
  chargerPowerKw?: number;

  @ApiProperty({ format: "date-time" })
  startsAt: string;

  @ApiProperty({ format: "date-time" })
  endsAt: string;

  @ApiProperty({ type: "integer" })
  durationMinutes: number;

  @ApiProperty()
  energyKwh: number;

  @ApiProperty({ format: "date-time" })
  bookedAt: string;
}

export class OwnerBookingVehicleDto {
  @ApiProperty()
  nickname: string;

  @ApiPropertyOptional()
  registrationNumber?: string;

  @ApiPropertyOptional()
  batteryKwh?: number;

  @ApiProperty()
  connectorType: string;
}

export class OwnerBookingChargingDto {
  @ApiPropertyOptional()
  socCurrent?: number;

  @ApiPropertyOptional()
  socTarget?: number;

  @ApiProperty()
  estimatedEnergyKwh: number;

  @ApiProperty()
  tariffPaisePerKwh: number;

  @ApiProperty({ type: "integer" })
  estimatedCostPaise: number;

  @ApiPropertyOptional()
  batteryKwh?: number;
}

export class OwnerBookingCustomerDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional()
  phone?: string;
}

/** Everything the owner sees about one booking, in the four sections of the detail page. */
export class OwnerBookingDetailDto {
  @ApiPropertyOptional({ format: "date-time", description: "The slot it had before the driver rescheduled it" })
  rescheduledFrom?: string;

  @ApiProperty()
  id: string;

  @ApiProperty({ type: CorrectionInfoDto, description: "Whether the owner may correct the energy now (decided by the server), and the history of corrections. Owner only." })
  energyCorrection: CorrectionInfoDto;

  @ApiProperty()
  reference: string;

  @ApiProperty({ enum: BOOKING_STATUSES })
  status: BookingStatus;

  @ApiPropertyOptional({ description: "The rejection reason, or who cancelled" })
  statusNote?: string;

  @ApiProperty({ type: OwnerBookingCustomerDto })
  customer: OwnerBookingCustomerDto;

  @ApiProperty({ type: OwnerBookingChargingDto, description: "What the driver asked for: battery levels, and the estimate worked out from them" })
  charging: OwnerBookingChargingDto;

  @ApiProperty({ type: OwnerBookingVehicleDto, nullable: true, description: "The car as booked. Null for bookings made before cars were saved with them." })
  vehicle: OwnerBookingVehicleDto | null;

  @ApiProperty()
  carLabel: string;

  @ApiProperty({ type: OwnerBookingSlotDto })
  booking: OwnerBookingSlotDto;

  @ApiProperty({ type: OwnerBookingPaymentDto })
  payment: OwnerBookingPaymentDto;

  @ApiPropertyOptional({ type: CancellationDto, description: "The driver's late cancellation request and the decision on it" })
  cancellation?: CancellationDto;

  @ApiProperty({ description: "True while that request waits for the owner" })
  cancellationOpen: boolean;

  @ApiProperty({ type: OwnerBookingTimelineDto })
  timeline: OwnerBookingTimelineDto;

  @ApiProperty({ type: [OwnerBookingIssueDto] })
  issues: OwnerBookingIssueDto[];
}

export class OwnerBookingListDto {
  @ApiProperty({ type: [OwnerBookingRowDto] })
  bookings: OwnerBookingRowDto[];
}

export class OwnerBookingWrapperDto {
  @ApiProperty({ type: OwnerBookingDetailDto })
  booking: OwnerBookingDetailDto;
}
