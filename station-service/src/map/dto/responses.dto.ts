import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { LatLng } from "../../clients/routing/routing.client";
import { PublicStationDto } from "../../stations/dto/responses.dto";

export class RouteDto {
  @ApiProperty({ type: "array", items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, description: "[lat, lng] pairs from start to finish" })
  path: LatLng[];

  @ApiProperty()
  distanceMeters: number;

  @ApiProperty()
  durationSeconds: number;
}

export class NearbyStationDto {
  @ApiProperty({ type: PublicStationDto })
  station: PublicStationDto;

  @ApiProperty({ description: "In a straight line" })
  distanceKm: number;

  @ApiPropertyOptional({ description: "The most power the station's connector of the car's type gives. Absent when the station does not say" })
  connectorPowerKw?: number;
}

export class NearbyStationsDto {
  @ApiProperty()
  limit: number;

  @ApiProperty({ description: "There were more than the limit: only the nearest are here" })
  truncated: boolean;

  @ApiProperty({ type: [NearbyStationDto] })
  stations: NearbyStationDto[];
}
