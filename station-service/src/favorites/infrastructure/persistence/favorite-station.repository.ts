/** Drivers' saved stations. One row per driver and station. */
export abstract class FavoriteStationRepository {
  /** Newest first. */
  abstract listStationIds(userId: string): Promise<string[]>;

  /** Saving the same station twice changes nothing. */
  abstract add(userId: string, stationId: string): Promise<void>;

  abstract remove(userId: string, stationId: string): Promise<void>;
}
