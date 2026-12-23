import type { IStation } from "@/models/station/station.model";

export interface IFavoriteRepository {
  listStationIds(userId: string): Promise<string[]>;
  add(userId: string, stationId: string): Promise<void>;
  remove(userId: string, stationId: string): Promise<void>;
}

export interface IFavoriteList {
  /** Every saved station's id, newest first. */
  stationIds: string[];
  /** The saved stations that are bookable now, in the same order. */
  stations: IStation[];
}

export interface IFavoriteService {
  list(userId: string): Promise<IFavoriteList>;
  add(userId: string, stationId: string): Promise<void>;
  remove(userId: string, stationId: string): Promise<void>;
}
