import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsIn, IsString } from "class-validator";
import { CAR_MESSAGES } from "../../constants/messages";
import { Trim, Uppercase } from "../../utils/transformers";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { type CarInput, CONNECTOR_TYPES, type ConnectorType } from "../domain/car";

/** Letters, digits, spaces and dashes, e.g. KL-07-AB-1234 or KL 07 AB 1234. */
const REGISTRATION = /^[A-Z0-9][A-Z0-9 -]{3,18}$/;

/** What a driver enters for a car. */
@Strict()
export class CreateCarDto implements CarInput {
  @ApiProperty({ maxLength: 40, example: "Fortuner" })
  @MaxText(40, CAR_MESSAGES.NICKNAME_TOO_LONG)
  @MinText(1, CAR_MESSAGES.NICKNAME_REQUIRED)
  @IsString({ message: CAR_MESSAGES.NICKNAME_REQUIRED })
  @Trim()
  nickname: string;

  @ApiProperty({ example: "KL-07-AB-1234" })
  @Satisfies((value) => typeof value === "string" && REGISTRATION.test(value), CAR_MESSAGES.REGISTRATION_INVALID)
  @Uppercase()
  @Trim()
  registrationNumber: string;

  @ApiProperty({ minimum: 1, maximum: 300, example: 40.5 })
  @Satisfies((value) => typeof value === "number" && value >= 1 && value <= 300, CAR_MESSAGES.BATTERY_INVALID)
  batteryKwh: number;

  @ApiProperty({ enum: CONNECTOR_TYPES })
  @IsIn(CONNECTOR_TYPES, { message: CAR_MESSAGES.CONNECTOR_REQUIRED })
  connectorType: ConnectorType;
}

/** Only the fields that change. A field that is null is not the same as one left out. */
@Strict()
export class UpdateCarDto extends PartialType(CreateCarDto, { skipNullProperties: false }) {}
