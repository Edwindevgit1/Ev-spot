import type { IStationRepository } from "../interfaces/repository/IStationRepository.js";
import type { IStationMapService } from "../interfaces/service/IStationMapService.js";
import type { IStation } from "../models/station.model.js";

export class StationMapService implements IStationMapService {
  constructor(private _stations: IStationRepository) {}

  /** Drivers see only approved stations. The limit keeps one large box from loading the whole table. */
  async listApprovedInBox(box: { west: number; south: number; east: number; north: number }): Promise<IStation[]> {
    return await this._stations.findApprovedInBox(box, 500);
  }
}
