import type { IPublicStationDTO } from "../../station/dtos/station.dto.js";

export interface IFavoriteListResponseDTO {
  /** Ids of every station the driver saved. */
  stationIds: string[];
  /** The saved stations that are still bookable, in the driver's order. Same shape the map uses. */
  stations: IPublicStationDTO[];
}
