import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsArray, IsIn, IsInt, IsNumber, IsString, Max, Min, ValidateNested } from "class-validator";
import { STATION_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { CONNECTOR_TYPES, type ConnectorType, MAX_TARIFF_PAISE_PER_KWH, MIN_TARIFF_PAISE_PER_KWH, OWNER_STATUSES, type OwnerStatus, PROVIDER_TYPES, type ProviderType } from "../domain/station";

export class ConnectorDto {
  @ApiProperty({ enum: CONNECTOR_TYPES })
  @IsIn(CONNECTOR_TYPES, { message: STATION_MESSAGES.CONNECTOR_INVALID })
  type: ConnectorType;

  @ApiPropertyOptional({ maximum: 500, exclusiveMinimum: true, minimum: 0, example: 60 })
  @Satisfies<number>((powerKw) => powerKw > 0 && powerKw <= 500, STATION_MESSAGES.CONNECTOR_INVALID)
  @IsNumber({}, { message: STATION_MESSAGES.CONNECTOR_INVALID })
  @Optional()
  powerKw?: number;
}

@Strict()
export class CreateStationDto {
  @ApiProperty({ minLength: 2, maxLength: 80, example: "Kochi Marina Charger" })
  @MaxText(80, STATION_MESSAGES.NAME_INVALID)
  @MinText(2, STATION_MESSAGES.NAME_INVALID)
  @IsString({ message: STATION_MESSAGES.NAME_INVALID })
  @Trim()
  name: string;

  @ApiProperty({ minLength: 5, maxLength: 200, example: "Marine Drive, Ernakulam" })
  @MaxText(200, STATION_MESSAGES.ADDRESS_INVALID)
  @MinText(5, STATION_MESSAGES.ADDRESS_INVALID)
  @IsString({ message: STATION_MESSAGES.ADDRESS_INVALID })
  @Trim()
  address: string;

  @ApiProperty({ minimum: -90, maximum: 90, example: 9.9816 })
  @Max(90, { message: STATION_MESSAGES.LOCATION_INVALID })
  @Min(-90, { message: STATION_MESSAGES.LOCATION_INVALID })
  @IsNumber({}, { message: STATION_MESSAGES.LOCATION_INVALID })
  latitude: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 76.2791 })
  @Max(180, { message: STATION_MESSAGES.LOCATION_INVALID })
  @Min(-180, { message: STATION_MESSAGES.LOCATION_INVALID })
  @IsNumber({}, { message: STATION_MESSAGES.LOCATION_INVALID })
  longitude: number;

  @ApiProperty({ type: [ConnectorDto], minItems: 1, maxItems: 6 })
  @ValidateNested({ each: true })
  @Satisfies<unknown[]>((list) => list.length >= 1 && list.length <= 6 && list.every((c) => c instanceof ConnectorDto), STATION_MESSAGES.CONNECTOR_INVALID)
  @IsArray({ message: STATION_MESSAGES.CONNECTOR_INVALID })
  @Type(() => ConnectorDto)
  connectors: ConnectorDto[];

  @ApiProperty({ enum: PROVIDER_TYPES })
  @IsIn(PROVIDER_TYPES, { message: STATION_MESSAGES.PROVIDER_INVALID })
  providerType: ProviderType;

  @ApiPropertyOptional({ minimum: MIN_TARIFF_PAISE_PER_KWH, maximum: MAX_TARIFF_PAISE_PER_KWH, description: "Price per kWh in paise. Left out, a new station charges the default" })
  @Max(MAX_TARIFF_PAISE_PER_KWH, { message: STATION_MESSAGES.TARIFF_INVALID })
  @Min(MIN_TARIFF_PAISE_PER_KWH, { message: STATION_MESSAGES.TARIFF_INVALID })
  @IsInt({ message: STATION_MESSAGES.TARIFF_INVALID })
  @Optional()
  tariffPaisePerKwh?: number;

  @ApiPropertyOptional({ enum: OWNER_STATUSES })
  @IsIn(OWNER_STATUSES, { message: STATION_MESSAGES.STATUS_INVALID })
  @Optional()
  status?: OwnerStatus;
}
