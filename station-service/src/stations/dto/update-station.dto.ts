import { PartialType } from "@nestjs/swagger";
import { Strict } from "../../utils/validators/strict.decorator";
import { CreateStationDto } from "./create-station.dto";

/** Every field is optional on edit. Only the fields sent are changed. */
@Strict()
export class UpdateStationDto extends PartialType(CreateStationDto, { skipNullProperties: false }) {}
