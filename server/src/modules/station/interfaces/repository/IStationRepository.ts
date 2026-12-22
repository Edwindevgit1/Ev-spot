import type { ConnectorType, IStation } from "../../models/station.model.js";

/** What this server may ask of its copy of the stations. Read only: changes come from the station service. */
export interface IStationRepository {
  /** The owner's stations, newest first. */
  findByOwner(ownerId: string): Promise<IStation[]>;
  /** One station a driver can use right now, or null. */
  findApprovedById(stationId: string): Promise<IStation | null>;
  /** The stations among these ids that a driver can see right now. */
  findApprovedByIds(stationIds: string[]): Promise<IStation[]>;
  /** Stations a driver can see that have a connector of this type. */
  findApprovedWithConnector(type: ConnectorType): Promise<IStation[]>;
  /** Stations a driver can see inside a box. At most `limit` are returned. */
  findApprovedInBox(box: { west: number; south: number; east: number; north: number }, limit: number): Promise<IStation[]>;
}
