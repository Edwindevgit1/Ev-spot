import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CONNECTOR_TYPES, type ConnectorType } from "../../clients/station/station";

export class ChargerStateDto {
  @ApiProperty({ type: "integer", description: "The charger's place in the station's list" })
  chargerIndex: number;

  @ApiProperty()
  chargerId: string;

  @ApiProperty({ enum: CONNECTOR_TYPES })
  connectorType: ConnectorType;

  @ApiPropertyOptional()
  powerKw?: number;

  @ApiProperty({ enum: ["AC", "DC"] })
  current: "AC" | "DC";

  @ApiPropertyOptional({ description: "Present when a car was given: whether this charger's connector fits it" })
  compatibleWithCar?: boolean;

  @ApiProperty({ enum: ["free", "in_use", "reserved"], description: "From EV Spot's own records only: a charger used outside EV Spot is not seen here" })
  recordedOccupancy: "free" | "in_use" | "reserved";

  @ApiPropertyOptional({ enum: ["walk_in_session", "booking_in_progress", "booking_slot_now"] })
  occupancyReason?: "walk_in_session" | "booking_in_progress" | "booking_slot_now";
}

export class StationAvailabilitySummaryDto {
  @ApiProperty()
  chargers: number;

  @ApiProperty()
  recordedFree: number;

  @ApiPropertyOptional({ description: "Present when a car was given" })
  compatible?: number;

  @ApiPropertyOptional()
  recordedFreeCompatible?: number;
}

export class StationAvailabilityDto {
  @ApiProperty()
  stationId: string;

  @ApiPropertyOptional()
  stationCode?: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  tariffPaisePerKwh: number;

  @ApiProperty({ enum: ["available", "busy", "offline"], description: "Set by hand by the station owner. Not checked against anything." })
  ownerReportedStatus: "available" | "busy" | "offline";

  @ApiProperty({ type: [ChargerStateDto] })
  chargers: ChargerStateDto[];

  @ApiProperty({ type: StationAvailabilitySummaryDto })
  summary: StationAvailabilitySummaryDto;
}

export class AvailabilityDto {
  @ApiProperty({ format: "date-time" })
  checkedAt: string;

  @ApiProperty({ enum: ["not_verified"], description: 'Always "not_verified": EV Spot has no live charger telemetry' })
  physicalAvailability: "not_verified";

  @ApiProperty()
  notice: string;

  @ApiProperty({ type: [StationAvailabilityDto] })
  stations: StationAvailabilityDto[];

  @ApiProperty({ type: [String], description: "Ids asked for that are not a station a driver can use right now (missing, not approved, blocked or suspended)" })
  unavailableStationIds: string[];
}
