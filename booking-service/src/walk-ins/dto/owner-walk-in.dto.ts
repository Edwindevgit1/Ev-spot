import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CONNECTOR_TYPES, type ConnectorType } from "../../clients/station/station";
import { CorrectionInfoDto } from "../../energy-payments/dto/energy-correction.dto";
import { WALK_IN_STATUSES, type WalkInStatus } from "../domain/walk-in";

export class StationConnectorDto {
  @ApiProperty({ enum: CONNECTOR_TYPES })
  type: ConnectorType;

  @ApiPropertyOptional()
  powerKw?: number;
}

/** One row in the owner's walk-in list. */
export class OwnerWalkInRowDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  reference: string;

  @ApiProperty({ enum: WALK_IN_STATUSES })
  status: WalkInStatus;

  @ApiProperty()
  active: boolean;

  @ApiPropertyOptional({ type: "integer", description: "Place in the line while waiting for a charger (1 is next)" })
  queuePosition?: number;

  @ApiProperty()
  stationId: string;

  @ApiProperty()
  stationName: string;

  @ApiProperty()
  carLabel: string;

  @ApiPropertyOptional()
  chargerId?: string;

  @ApiProperty({ format: "date-time" })
  requestedAt: string;

  @ApiPropertyOptional()
  consumedKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  consumedPaise?: number;
}

export class OwnerWalkInTimelineDto {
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
}

export class OwnerWalkInPaymentDto {
  @ApiPropertyOptional()
  consumedKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  consumedPaise?: number;

  @ApiProperty()
  paid: boolean;

  @ApiPropertyOptional({ type: "integer" })
  ownerEarnedPaise?: number;
}

export class OwnerWalkInChargingDto {
  @ApiPropertyOptional()
  socCurrent?: number;

  @ApiPropertyOptional()
  socTarget?: number;

  @ApiPropertyOptional()
  energyKwh?: number;

  @ApiProperty()
  tariffPaisePerKwh: number;

  @ApiPropertyOptional({ type: "integer" })
  estimatedCostPaise?: number;
}

export class OwnerWalkInChargerDto {
  @ApiProperty()
  id: string;

  @ApiPropertyOptional({ enum: ["AC", "DC"] })
  type?: "AC" | "DC";

  @ApiPropertyOptional({ enum: CONNECTOR_TYPES })
  connector?: ConnectorType;

  @ApiPropertyOptional()
  powerKw?: number;
}

export class OwnerWalkInStationDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional()
  code?: string;

  @ApiProperty({ type: [StationConnectorDto] })
  connectors: StationConnectorDto[];
}

export class OwnerWalkInVehicleDto {
  @ApiProperty()
  nickname: string;

  @ApiPropertyOptional()
  registrationNumber?: string;

  @ApiProperty({ enum: CONNECTOR_TYPES })
  connectorType: ConnectorType;

  @ApiProperty()
  batteryKwh: number;
}

export class OwnerWalkInCustomerDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiPropertyOptional()
  email?: string;
}

/** One walk-in in full, as the owner's detail page shows it. Same sections as a booking. */
export class OwnerWalkInDetailDto {
  @ApiPropertyOptional({ format: "date-time", description: "The next booked slot on the reserved charger: the walk-in has to stop by then" })
  stopBy?: string;

  @ApiProperty()
  id: string;

  @ApiProperty({ type: CorrectionInfoDto, description: "Whether the owner may correct the energy now (decided by the server), and the history of corrections. Owner only." })
  energyCorrection: CorrectionInfoDto;

  @ApiProperty()
  reference: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty({ enum: WALK_IN_STATUSES })
  status: WalkInStatus;

  @ApiPropertyOptional()
  statusNote?: string;

  @ApiPropertyOptional({ type: "integer", description: "Place in the line while waiting for a charger (1 is next)" })
  queuePosition?: number;

  @ApiProperty({ type: OwnerWalkInCustomerDto })
  customer: OwnerWalkInCustomerDto;

  @ApiProperty()
  carLabel: string;

  @ApiProperty({ type: OwnerWalkInVehicleDto })
  vehicle: OwnerWalkInVehicleDto;

  @ApiProperty({ type: OwnerWalkInStationDto })
  station: OwnerWalkInStationDto;

  @ApiPropertyOptional({ type: OwnerWalkInChargerDto, description: "Set once the owner has reserved a charger" })
  charger?: OwnerWalkInChargerDto;

  @ApiProperty({ type: OwnerWalkInChargingDto })
  charging: OwnerWalkInChargingDto;

  @ApiProperty({ type: OwnerWalkInPaymentDto })
  payment: OwnerWalkInPaymentDto;

  @ApiProperty({ type: OwnerWalkInTimelineDto })
  timeline: OwnerWalkInTimelineDto;
}

export class OwnerWalkInListDto {
  @ApiProperty({ type: [OwnerWalkInRowDto] })
  walkIns: OwnerWalkInRowDto[];
}

export class OwnerWalkInDetailWrapperDto {
  @ApiProperty({ type: OwnerWalkInDetailDto })
  walkIn: OwnerWalkInDetailDto;
}
