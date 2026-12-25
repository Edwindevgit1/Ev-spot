import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { Matches } from "class-validator";
import { AVAILABILITY_MESSAGES as M } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { Satisfies } from "../../utils/validators/satisfies.validator";

const ANY_CASE_ID = /^[a-f0-9]{24}$/i;
export const MAX_AVAILABILITY_STATIONS = 20;

const idsOf = ({ value }: { value: unknown }): string[] => (typeof value === "string" ? [...new Set(value.split(",").map((id) => id.trim().toLowerCase()))] : []);

export class AvailabilityQueryDto {
  @ApiProperty({ type: String, example: "0123456789abcdef01234567,89abcdef0123456789abcdef", description: `Station ids, separated by commas: 1 to ${MAX_AVAILABILITY_STATIONS}` })
  @Satisfies<string[]>((ids) => Array.isArray(ids) && ids.length >= 1 && ids.length <= MAX_AVAILABILITY_STATIONS && ids.every((id) => ANY_CASE_ID.test(id)), M.IDS_INVALID)
  @Transform(idsOf)
  ids: string[];

  @ApiPropertyOptional({ description: "One of the driver's cars: says which chargers fit it" })
  @Matches(ANY_CASE_ID, { message: M.CAR_INVALID })
  @Optional()
  carId?: string;
}
