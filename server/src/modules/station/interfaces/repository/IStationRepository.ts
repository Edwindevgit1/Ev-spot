import type { IStation, ReviewStatus } from "../../models/station.model.js";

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
  /** Sets the admin's decision. Returns null when the station does not exist. */
  setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null>;
  /** The owner's id as a string, or null when the station does not exist. */
  findOwnerId(stationId: string): Promise<string | null>;
}
