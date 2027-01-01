import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ChargingInfoDto, PaymentInfoDto } from "../../energy-payments/dto/session-status.dto";
import { BOOKING_STATUSES, type BookingStatus, PAYMENT_STATUSES, type PaymentStatus } from "../domain/booking";

export class QuoteDto {
  @ApiProperty({ description: "The driver's car and what they asked for" })
  batteryKwh: number;

  @ApiProperty()
  socCurrent: number;

  @ApiProperty()
  socTarget: number;

  @ApiProperty({ description: "The estimated energy needed: battery × (target − current) ÷ 100. An estimate, before charging losses." })
  energyKwh: number;

  @ApiProperty({ description: "The station's price per kWh, in paise" })
  tariffPaisePerKwh: number;

  @ApiProperty({ type: "integer", description: "The estimated charging cost: energy × tariff. The final cost is on the energy actually delivered." })
  estimatedCostPaise: number;

  @ApiPropertyOptional({ type: "integer", description: "About how long that takes at this charger, in minutes. Absent when the charger's power is not stated." })
  estimatedMinutes?: number;

  @ApiProperty({ type: "integer", description: "The fixed fee for reserving the slot, paid when booking" })
  bookingFeePaise: number;

  @ApiProperty({ type: "integer", description: "What is paid now: only the booking fee" })
  amountPaise: number;

  @ApiProperty({ type: "integer", description: "The charger the price is for: its place in the station's connector list, and its ID" })
  chargerIndex: number;

  @ApiProperty()
  chargerId: string;
}

/** A late cancellation request and what the owner decided. */
export class CancellationDto {
  @ApiProperty()
  reason: string;

  @ApiProperty({ format: "date-time" })
  requestedAt: string;

  @ApiPropertyOptional({ enum: ["approved", "rejected"] })
  decision?: "approved" | "rejected";

  @ApiPropertyOptional({ format: "date-time" })
  decidedAt?: string;

  @ApiPropertyOptional()
  decisionNote?: string;

  @ApiPropertyOptional({ description: "True when nobody answered before the slot began and it was approved automatically" })
  auto?: boolean;
}

export class BookingDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: "Short booking ID shown to the driver, e.g. BKG-1A2B3C4D." })
  reference: string;

  @ApiPropertyOptional({ description: "The driver's own idempotency key, when the booking was made with one. Lets a client that lost the answer find its booking." })
  clientRequestId?: string;

  @ApiProperty()
  stationId: string;

  @ApiProperty()
  stationName: string;

  @ApiPropertyOptional()
  stationCode?: string;

  @ApiProperty()
  carLabel: string;

  @ApiPropertyOptional()
  chargerId?: string;

  @ApiPropertyOptional({ enum: ["AC", "DC"] })
  chargerType?: "AC" | "DC";

  @ApiProperty({ format: "date-time" })
  startsAt: string;

  @ApiProperty({ format: "date-time" })
  endsAt: string;

  @ApiProperty({ format: "date-time" })
  bookedAt: string;

  @ApiPropertyOptional({ description: "Battery level when booking and the level wanted, in percent" })
  socCurrent?: number;

  @ApiPropertyOptional()
  socTarget?: number;

  @ApiProperty({ description: "The estimated energy needed" })
  energyKwh: number;

  @ApiProperty({ description: "The station's price per kWh when booked, in paise" })
  tariffPaisePerKwh: number;

  @ApiProperty({ type: "integer" })
  bookingFeePaise: number;

  @ApiProperty({ type: "integer", description: "The estimated charging cost: estimated energy × tariff" })
  estimatedCostPaise: number;

  @ApiProperty({ type: "integer", description: "Paid when booking: the booking fee" })
  amountPaise: number;

  @ApiPropertyOptional({ description: "What was used, and its price, once the session is completed" })
  consumedKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  consumedPaise?: number;

  @ApiPropertyOptional({ type: "integer", description: "What the driver has to pay now, while the booking is awaiting payment" })
  energyDuePaise?: number;

  @ApiProperty({ type: "integer", description: "Total returned to the driver so far" })
  refundedPaise: number;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  paymentStatus: PaymentStatus;

  @ApiProperty({ enum: BOOKING_STATUSES })
  status: BookingStatus;

  @ApiPropertyOptional({ description: "The rejection reason, or who cancelled" })
  statusNote?: string;

  @ApiProperty({ format: "date-time", description: "Cancelled by this moment, the booking is refunded. After it, the booking fee is not." })
  freeCancelUntil: string;

  @ApiPropertyOptional({ format: "date-time", description: "While the station has not confirmed: the driver can cancel until this moment" })
  cancellableUntil?: string;

  @ApiPropertyOptional({ type: CancellationDto })
  cancellation?: CancellationDto;

  @ApiPropertyOptional({ type: "integer" })
  chargerIndex?: number;

  @ApiProperty({ format: "date-time", description: "Until this moment the booking can be rescheduled, if it has not been already" })
  rescheduleUntil: string;

  @ApiPropertyOptional({ format: "date-time", description: "The slot it had before it was rescheduled" })
  rescheduledFrom?: string;

  @ApiProperty({ type: PaymentInfoDto, description: "The payment for the energy, worked out by the server (Phase 7b)" })
  payment: PaymentInfoDto;

  @ApiProperty({ type: ChargingInfoDto, description: "What the station has recorded about the charging. Not live data." })
  charging: ChargingInfoDto;
}

export class BookingListDto {
  @ApiProperty({ type: [BookingDto] })
  bookings: BookingDto[];
}

export class BookingWrapperDto {
  @ApiProperty({ type: BookingDto })
  booking: BookingDto;
}

/** POST /bookings/requests/:clientRequestId/close. Only `closed` proves no booking exists or can be made under the key. */
export class BookingRequestCloseDto {
  @ApiProperty({ enum: ["closed", "created", "in_progress", "unprovable"] })
  outcome: "closed" | "created" | "in_progress" | "unprovable";

  @ApiPropertyOptional({ type: BookingDto })
  booking?: BookingDto;
}

export class BookingCreatedDto extends BookingWrapperDto {
  @ApiPropertyOptional()
  replayed?: boolean;
}

export class ExcludedSlotsDto {
  @ApiProperty()
  past: number;

  @ApiProperty()
  beyondWindow: number;

  @ApiProperty()
  booked: number;

  @ApiProperty()
  driverBusy: number;
}

export class SlotDto {
  @ApiProperty({ format: "date-time" })
  startsAt: string;

  @ApiProperty({ format: "date-time" })
  endsAt: string;
}

export class ChargerSlotsDto {
  @ApiProperty({ type: "integer" })
  chargerIndex: number;

  @ApiProperty({ description: "Station code plus the charger number, e.g. EVS-000001-C2." })
  chargerId: string;

  @ApiProperty()
  connectorType: string;

  @ApiPropertyOptional()
  powerKw?: number;

  @ApiProperty({ enum: ["AC", "DC"] })
  current: "AC" | "DC";

  @ApiProperty({ type: [SlotDto] })
  slots: SlotDto[];

  @ApiProperty({ type: [SlotDto], description: "Slots another driver has, or is using now" })
  bookedSlots: SlotDto[];

  @ApiProperty({ type: ExcludedSlotsDto })
  excluded: ExcludedSlotsDto;
}

/** GET /bookings/slots: one day's bookable slots at a station, per charger that fits the car. */
export class SlotListDto {
  @ApiProperty()
  stationId: string;

  @ApiProperty({ description: 'The IST date the slots are for, YYYY-MM-DD ("today" and "tomorrow" are resolved to it)' })
  date: string;

  @ApiProperty({ enum: ["Asia/Kolkata"] })
  timeZone: "Asia/Kolkata";

  @ApiProperty({ type: "integer" })
  slotMinutes: number;

  @ApiProperty({ format: "date-time", description: "When this was worked out. Booking re-checks the slot, so a slot taken since then is refused with SLOT_TAKEN." })
  checkedAt: string;

  @ApiProperty({ type: [ChargerSlotsDto] })
  chargers: ChargerSlotsDto[];
}

export class TakenStartsDto {
  @ApiProperty({ type: [String], description: "Start times already booked on the charger" })
  starts: string[];

  @ApiProperty({ type: [String], description: "Those of `starts` that the signed-in driver booked" })
  ownStarts: string[];
}
