import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/*
 * What the driver is told about a session's payment and charging (Phase 7b). Derived from the session and its payment record on the
 * server; clients and the agent read these values and never work them out. Nothing here is live data: EV Spot has no charger
 * telemetry. Every figure is typed in by the station owner, or (for a booking's estimate) given by the driver when booking.
 */

/**
 * not_due: no energy payment is owed (charging has not finished, or the session ended without one).
 * unpaid: finished and waiting for the driver. processing: a payment attempt is in progress (the money may or may not have moved yet).
 * paid: the energy was paid. written_off: support closed the unpaid energy; the driver was not charged for it.
 */
export type PaymentInfoStatus = "not_due" | "unpaid" | "processing" | "paid" | "written_off";

export class PaymentInfoDto {
  @ApiProperty({ enum: ["not_due", "unpaid", "processing", "paid", "written_off"] })
  status: PaymentInfoStatus;

  @ApiProperty({ type: "integer", description: "What the driver owes for the energy now, in paise. 0 unless the status is unpaid or processing." })
  amountDuePaise: number;

  @ApiProperty({ type: "integer", description: "What the driver paid for the energy, in paise. 0 unless the status is paid." })
  amountPaidPaise: number;

  @ApiPropertyOptional({ type: "integer", description: "The unpaid energy that was written off, in paise. Present only when the status is written_off." })
  amountWrittenOffPaise?: number;

  @ApiProperty({
    type: "integer",
    description:
      "Changes whenever the authoritative amount changes (an owner correction or a write-off adds one; reads, payment attempts and payouts never do). A caller that confirmed an amount confirmed this revision of it.",
  })
  revision: number;

  @ApiProperty({ enum: ["owner_entered"], description: "Where the amount comes from: the energy the station owner entered, priced by the server at the tariff" })
  amountBasis: "owner_entered";
}

/**
 * not_started: charging has not begun. charging: the station started it and has not finished it. finished: the station entered the
 * energy delivered. not_applicable: the session ended without charging (declined, cancelled). unknown: a status this server does not map.
 * None of these is read from a charger: it is the state the station owner recorded.
 */
export type ChargingInfoState = "not_started" | "charging" | "finished" | "not_applicable" | "unknown";

/**
 * Where an estimate comes from. station_reported_estimate: the battery levels the station entered when it started the session (walk-ins).
 * booking_request_estimate: the levels the driver gave when booking, which the station's start does not change (bookings).
 * Either way an estimate of the energy needed, never a measurement and never the energy delivered.
 */
export type ChargingEstimateSource = "station_reported_estimate" | "booking_request_estimate";

export class DeliveredEnergyDto {
  @ApiProperty()
  energyKwh: number;

  @ApiProperty({ enum: ["owner_entered"] })
  source: "owner_entered";
}

export class ChargingEstimateDto {
  @ApiPropertyOptional()
  startSocPercent?: number;

  @ApiPropertyOptional()
  targetSocPercent?: number;

  @ApiProperty({ description: "The estimated energy needed to go from the start to the target level, before charging losses" })
  energyKwh: number;

  @ApiProperty({ enum: ["station_reported_estimate", "booking_request_estimate"] })
  source: ChargingEstimateSource;
}

export class ChargingInfoDto {
  @ApiProperty({ enum: ["not_started", "charging", "finished", "not_applicable", "unknown"] })
  state: ChargingInfoState;

  @ApiPropertyOptional({ format: "date-time", description: "When the station started the session" })
  startedAt?: string;

  @ApiPropertyOptional({ format: "date-time", description: "When the station finished it (walk-ins record this; a booking does not)" })
  finishedAt?: string;

  @ApiPropertyOptional({ type: ChargingEstimateDto, description: "Present once charging has started. Not a live figure: it never changes while charging." })
  estimate?: ChargingEstimateDto;

  @ApiPropertyOptional({ type: DeliveredEnergyDto, description: "Present once the station has finished the session: the energy it entered as delivered" })
  delivered?: DeliveredEnergyDto;
}
