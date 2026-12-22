import type { IStation } from "../../models/station.model.js";

export interface IStationMapService {
  /** Public map: approved stations inside a box. Owners and contact details are not included. */
  listApprovedInBox(box: { west: number; south: number; east: number; north: number }): Promise<IStation[]>;
}
