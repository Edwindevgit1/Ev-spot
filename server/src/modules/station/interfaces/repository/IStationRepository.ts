import type { IStation, OwnerStatus, ReviewStatus, StationStatus } from "../../models/station.model.js";

/** What a block or unblock writes to the station. */
export interface IBlockChange {
  blocked: boolean;
  status: StationStatus;
  statusBeforeBlock?: OwnerStatus;
  blockReason?: string;
}

/** What the service layer may ask of the station store. Only DB operations, no business rules. */
export interface IStationRepository {
  /** The owner's own stations, newest first. */
  findByOwner(ownerId: string): Promise<IStation[]>;
  /** One of this owner's stations, or null when it is not theirs or does not exist. */
  findOneForOwner(ownerId: string, stationId: string): Promise<IStation | null>;
  /** Approved stations inside a box. At most `limit` are returned. */
  findApprovedInBox(box: { west: number; south: number; east: number; north: number }, limit: number): Promise<IStation[]>;
  /** One station with its owner populated, or null when it does not exist. */
  findForReviewById(stationId: string): Promise<(IStation & { ownerId: unknown }) | null>;
  /** Every station, or those in one review state. Oldest first. The owner is populated. */
  findForReview(status?: ReviewStatus): Promise<(IStation & { ownerId: unknown })[]>;
  create(data: Partial<IStation>): Promise<IStation>;
  /** Updates only a station this owner holds. Returns null when it is not theirs or does not exist. */
  updateForOwner(ownerId: string, stationId: string, data: Partial<IStation>): Promise<IStation | null>;
  /** Deletes only a station this owner holds. Returns false when it is not theirs or does not exist. */
  deleteForOwner(ownerId: string, stationId: string): Promise<boolean>;
  /** Sets the admin's decision. Returns null when the station does not exist. */
  setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null>;
  /** Sets or clears the admin block, with the status and reason that go with it. Returns null when the station does not exist. */
  setBlocked(stationId: string, change: IBlockChange): Promise<IStation | null>;
}
