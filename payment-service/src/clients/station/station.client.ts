/** The station figures for the admin dashboard. */
export interface StationsOverview {
  approved: number;
  /** Waiting for review, the longest-waiting first. */
  pending: { _id: unknown; name: string; code: string; ownerId: unknown; createdAt: Date }[];
  /** The latest reviews. */
  reviewed: { name: string; code: string; ownerId: unknown; reviewStatus: string; reviewedAt: Date }[];
}

/** What this service asks of the station service. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class StationClient {
  abstract overview(recentLimit: number): Promise<StationsOverview>;
}
