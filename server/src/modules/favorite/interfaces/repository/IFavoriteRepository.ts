export interface IFavoriteRepository {
  /** Station ids this driver has saved, as strings. */
  listStationIds(userId: string): Promise<string[]>;
  /** Saves the station for this driver. Saving it again changes nothing. */
  add(userId: string, stationId: string): Promise<void>;
  /** Removes the station for this driver. Removing a station that is not saved changes nothing. */
  remove(userId: string, stationId: string): Promise<void>;
}
