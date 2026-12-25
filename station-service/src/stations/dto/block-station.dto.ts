import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { STATION_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** An admin must say why a station is blocked. The owner sees the reason. */
@Strict()
export class BlockStationDto {
  @ApiProperty({ minLength: 3, maxLength: 500, example: "Overcharging complaints" })
  @MaxText(500, STATION_MESSAGES.BLOCK_REASON_INVALID)
  @MinText(3, STATION_MESSAGES.BLOCK_REASON_INVALID)
  @IsString({ message: STATION_MESSAGES.BLOCK_REASON_INVALID })
  @Trim()
  reason: string;
}
