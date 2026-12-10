import type { IStation } from "../../../station/models/station.model.js";

/** A driver's saved stations: every saved id, and the details of the ones still bookable, newest first. */
export interface IFavoriteList {
  stationIds: string[];
  stations: IStation[];
}

export interface IFavoriteService {
  list(userId: string): Promise<IFavoriteList>;
  /** Saves an approved station. Throws NOT_FOUND for a station that is missing, unapproved or blocked. */
  add(userId: string, stationId: string): Promise<void>;
  remove(userId: string, stationId: string): Promise<void>;
}
