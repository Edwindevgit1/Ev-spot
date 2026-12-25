import { ApiProperty } from "@nestjs/swagger";
import { PublicStationDto } from "../../stations/dto/responses.dto";

export class FavoritesDto {
  @ApiProperty({ type: [String], description: "Every saved station, newest first" })
  stationIds: string[];

  @ApiProperty({ type: [PublicStationDto], description: "Those that can be booked now, in the same order" })
  stations: PublicStationDto[];
}
