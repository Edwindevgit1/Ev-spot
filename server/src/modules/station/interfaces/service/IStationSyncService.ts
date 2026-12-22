import type { IStationSyncRequestDTO } from "../../dtos/station.dto.js";

export interface IStationSyncService {
  /** Stores this version of a station, or removes a deleted one. "stale" when the copy is already newer. */
  apply(change: IStationSyncRequestDTO): Promise<"applied" | "stale">;
}
