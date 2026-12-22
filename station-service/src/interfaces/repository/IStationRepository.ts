import type { IStation, ReviewStatus } from "@/models/station/station.model";

export interface IBlockChange {
  blocked: boolean;
  status: IStation["status"];
  statusBeforeBlock?: IStation["statusBeforeBlock"];
  blockReason?: string;
}

/** Deleted stations are never returned, except to the sync (findUnsynced). */
export interface IStationRepository {
  findByOwner(ownerId: string): Promise<IStation[]>;
  findOneForOwner(ownerId: string, stationId: string): Promise<IStation | null>;
  findById(stationId: string): Promise<IStation | null>;
  /** Oldest first, so the admin works through the queue in order. */
  findForReview(status?: ReviewStatus): Promise<IStation[]>;
  create(data: Partial<IStation>): Promise<IStation>;
  updateForOwner(ownerId: string, stationId: string, data: Partial<IStation>): Promise<IStation | null>;
  /** Marks it deleted. It is removed for good by purge, once the server knows. */
  deleteForOwner(ownerId: string, stationId: string): Promise<IStation | null>;
  setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null>;
  setBlocked(stationId: string, change: IBlockChange): Promise<IStation | null>;
  findUnsynced(limit: number): Promise<IStation[]>;
  markSynced(stationId: string, version: number): Promise<void>;
  purge(stationId: string): Promise<void>;
}
