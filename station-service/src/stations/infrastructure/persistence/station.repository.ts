import type { ChangeDecisionKind, ConnectorType, PendingChange, ReviewStatus, Station } from "../../domain/station";

export interface BlockChange {
  blocked: boolean;
  status: Station["status"];
  statusBeforeBlock?: Station["statusBeforeBlock"];
  blockReason?: string;
}

/** The code, the versions and the times are the repository's to give. */
export type NewStation = Pick<Station, "ownerId" | "name" | "address" | "latitude" | "longitude" | "connectors" | "tariffPaisePerKwh" | "providerType" | "reviewStatus" | "reviewNote"> &
  Partial<Pick<Station, "status">>;

export type StationChange = Partial<Omit<NewStation, "ownerId"> & Pick<Station, "statusBeforeBlock">>;

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Whose stations may be shown: these owners', less those. */
export interface ShownOwners {
  live: string[];
  blocked: string[];
}

/** A station in the admin dashboard's lists. */
export type StationSummary = Pick<Station, "id" | "name" | "code" | "ownerId" | "reviewStatus"> & Partial<Pick<Station, "createdAt" | "reviewedAt">>;

export interface StationsOverview {
  approved: number;
  /** The longest-waiting first. */
  pending: StationSummary[];
  /** The latest decision first. */
  reviewed: StationSummary[];
}

/** Only database operations. Business rules are in the services. */
export abstract class StationRepository {
  /** Newest first. */
  abstract findByOwner(ownerId: string): Promise<Station[]>;
  abstract findOneForOwner(ownerId: string, stationId: string): Promise<Station | null>;
  abstract findById(stationId: string): Promise<Station | null>;
  /** Oldest first, so the admin works through the queue in order. */
  abstract findForReview(status?: ReviewStatus): Promise<Station[]>;
  abstract create(data: NewStation): Promise<Station>;
  abstract updateForOwner(ownerId: string, stationId: string, data: StationChange): Promise<Station | null>;
  /** Removes it for good, unless an admin has blocked it. */
  abstract deleteForOwner(ownerId: string, stationId: string): Promise<Station | null>;
  abstract setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<Station | null>;
  abstract setBlocked(stationId: string, change: BlockChange): Promise<Station | null>;
  /** Saves the change waiting for an admin, or removes it when there is none. `data` is applied to the station at once. */
  abstract setPendingChange(ownerId: string, stationId: string, data: StationChange, change: PendingChange | null): Promise<Station | null>;
  /** Null when the change is no longer the one submitted at that time. Approving applies it to the station. */
  abstract decideChange(stationId: string, submittedAt: Date, decision: ChangeDecisionKind, note: string): Promise<Station | null>;

  // ---- what drivers can see: approved and not blocked (see StationDirectoryService for their owners) ----
  abstract findShownById(stationId: string): Promise<Station | null>;
  abstract findShownByIds(stationIds: string[], owners: ShownOwners): Promise<Station[]>;
  /** With a connector of this type. */
  abstract findShownWithConnector(type: ConnectorType, owners: ShownOwners): Promise<Station[]>;
  /** Inside the box, at most `limit`. A box whose west is east of its east crosses the date line. */
  abstract findShownInBox(box: Box, owners: ShownOwners, limit: number): Promise<Station[]>;

  /** What the admin dashboard shows of stations. */
  abstract overview(limit: number): Promise<StationsOverview>;

  // ---- the outbox ----
  abstract findUnnoticed(limit: number): Promise<Station[]>;
  /** Records that the owner has been told about this version of the station. An older version than the one told is ignored. */
  abstract markNoticed(station: Station): Promise<void>;
}
