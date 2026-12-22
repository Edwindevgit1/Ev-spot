import type { IStationSyncRequestDTO } from "@/dtos/station.dto";

export interface IServerClient {
  /** True when the server has taken this version. Never throws. */
  syncStation(change: IStationSyncRequestDTO): Promise<boolean>;
}
