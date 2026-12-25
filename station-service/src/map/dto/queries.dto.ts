import { applyDecorators } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn } from "class-validator";
import { type LatLng, TRAVEL_MODES, type TravelMode } from "../../clients/routing/routing.client";
import { MAP_MESSAGES, NEARBY_MESSAGES } from "../../constants/messages";
import type { Box } from "../../stations/infrastructure/persistence/station.repository";
import { Satisfies } from "../../utils/validators/satisfies.validator";

const NUMBER = "-?\\d+(?:\\.\\d+)?";
const POINT = new RegExp(`^${NUMBER},${NUMBER}$`);
const BOX = new RegExp(`^${NUMBER},${NUMBER},${NUMBER},${NUMBER}$`);

const within = (value: number, limit: number): boolean => Math.abs(value) <= limit;

/** "9.93,76.26" -> [9.93, 76.26]. Undefined when it is not a point on Earth. */
function toLatLng(text: unknown): LatLng | undefined {
  if (typeof text !== "string" || !POINT.test(text)) return undefined;
  const [lat, lng] = text.split(",").map(Number) as LatLng;
  return within(lat, 90) && within(lng, 180) ? [lat, lng] : undefined;
}

/** "west,south,east,north" -> numbers. West may be greater than east when the box crosses the date line. */
function toBox(text: unknown): Box | undefined {
  if (typeof text !== "string" || !BOX.test(text)) return undefined;
  const [west, south, east, north] = text.split(",").map(Number) as [number, number, number, number];
  return within(west, 180) && within(east, 180) && within(south, 90) && within(north, 90) && south <= north ? { west, south, east, north } : undefined;
}

/** A text the address carries, read into a value. Refused when `read` finds none in it. */
const Read = (read: (text: unknown) => unknown, message: string): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => read(value)),
    Satisfies((value) => value !== undefined, message),
  );

export class BoxQueryDto {
  @ApiProperty({ type: String, example: "76.2,9.9,76.4,10.1", description: "west,south,east,north" })
  @Read(toBox, MAP_MESSAGES.BBOX_INVALID)
  bbox: Box;
}

export class RouteQueryDto {
  @ApiProperty({ type: String, example: "9.93,76.26", description: "latitude,longitude" })
  @Read(toLatLng, MAP_MESSAGES.COORDS_INVALID)
  from: LatLng;

  @ApiProperty({ type: String, example: "10.01,76.31", description: "latitude,longitude" })
  @Read(toLatLng, MAP_MESSAGES.COORDS_INVALID)
  to: LatLng;

  /** Driving unless the driver asks for a walk. */
  @ApiPropertyOptional({ enum: TRAVEL_MODES, default: "driving" })
  @IsIn(TRAVEL_MODES)
  mode: TravelMode = "driving";
}

const toDegrees = (limit: number) => (text: unknown) => (text !== undefined && within(Number(text), limit) ? Number(text) : undefined);

/** The driver's location. */
export class NearbyQueryDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 9.93 })
  @Read(toDegrees(90), NEARBY_MESSAGES.LOCATION_INVALID)
  lat: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 76.26 })
  @Read(toDegrees(180), NEARBY_MESSAGES.LOCATION_INVALID)
  lng: number;
}
