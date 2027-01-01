import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CONNECTOR_TYPES, type ConnectorType } from "../../clients/station/station";
import { ChargingInfoDto, PaymentInfoDto } from "../../energy-payments/dto/session-status.dto";
import { WALK_IN_STATUSES, type WalkInStatus } from "../domain/walk-in";

/** One walk-in as the driver sees it. */
export class WalkInDto {
  @ApiPropertyOptional({ format: "date-time", description: "The next booked slot on the reserved charger: the walk-in has to stop by then" })
  stopBy?: string;

  @ApiProperty()
  id: string;

  @ApiPropertyOptional({ description: "The idempotency key the walk-in was requested with, when there was one (the agent service matches on it)" })
  clientRequestId?: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty({ enum: WALK_IN_STATUSES })
  status: WalkInStatus;

  @ApiPropertyOptional({ type: "integer", description: "Place in the line while waiting for a charger (1 is next)" })
  queuePosition?: number;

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

  @ApiPropertyOptional({ enum: CONNECTOR_TYPES })
  chargerConnector?: ConnectorType;

  @ApiPropertyOptional({ enum: ["AC", "DC"] })
  chargerType?: "AC" | "DC";

  @ApiPropertyOptional()
  chargerPowerKw?: number;

  @ApiPropertyOptional()
  socCurrent?: number;

  @ApiPropertyOptional()
  socTarget?: number;

  @ApiPropertyOptional()
  energyKwh?: number;

  @ApiProperty()
  tariffPaisePerKwh: number;

  @ApiPropertyOptional({ description: "The exact energy and price, once the station has finished the session" })
  consumedKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  consumedPaise?: number;

  @ApiPropertyOptional()
  statusNote?: string;

  @ApiProperty({ format: "date-time" })
  requestedAt: string;

  @ApiPropertyOptional({ format: "date-time" })
  acceptedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  startedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  finishedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  completedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  rejectedAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  cancelledAt?: string;

  @ApiProperty({ type: PaymentInfoDto, description: "The payment for the energy, worked out by the server (Phase 7b)" })
  payment: PaymentInfoDto;

  @ApiProperty({ type: ChargingInfoDto, description: "What the station has recorded about the charging. Not live data." })
  charging: ChargingInfoDto;
}

export class WalkInListDto {
  @ApiProperty({ type: [WalkInDto] })
  walkIns: WalkInDto[];
}

export class WalkInWrapperDto {
  @ApiProperty({ type: WalkInDto })
  walkIn: WalkInDto;

  @ApiPropertyOptional({ description: "Only when the request carried a clientRequestId: true when the walk-in was made by an earlier request with that key" })
  replayed?: boolean;
}
