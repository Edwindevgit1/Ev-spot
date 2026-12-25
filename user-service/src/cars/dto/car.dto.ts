import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CONNECTOR_TYPES, type ConnectorType } from "../domain/car";

export class CarDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  nickname: string;

  @ApiPropertyOptional()
  registrationNumber?: string;

  @ApiPropertyOptional()
  batteryKwh?: number;

  @ApiProperty({ enum: CONNECTOR_TYPES })
  connectorType: ConnectorType;
}

export class OneCarDto {
  @ApiProperty({ type: CarDto })
  car: CarDto;
}

export class CarsDto {
  @ApiProperty({ type: [CarDto] })
  cars: CarDto[];
}
