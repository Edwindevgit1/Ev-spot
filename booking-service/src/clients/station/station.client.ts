import type { IStation } from "./station";

/** What this service asks of the station service, which owns stations. */
export abstract class StationClient {
  /** Only a station drivers can book: approved, not blocked or suspended, its owner not blocked and subscribed. */
  abstract findApprovedById(stationId: string): Promise<IStation | null>;

  abstract findApprovedByIds(stationIds: string[]): Promise<IStation[]>;

  /** Every station of one owner, newest first. */
  abstract findByOwner(ownerId: string): Promise<IStation[]>;
}
