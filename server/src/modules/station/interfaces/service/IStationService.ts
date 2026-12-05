import type { ICreateStationRequestDTO, IReviewStationRequestDTO, IUpdateStationRequestDTO } from "../../dtos/station.dto.js";
import type { IStation, ReviewStatus } from "../../models/station.model.js";
import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IStationService {
  /** Only the owner's own stations. Owners who are not approved yet see an empty list. */
  listMine(ownerId: string): Promise<IStation[]>;
  /** Approved owners only. The station starts pending admin review. */
  addStation(ownerId: string, data: ICreateStationRequestDTO): Promise<IStation>;
  /** Approved owners only, and only their own station. Editing details sends it back to pending review. */
  updateStation(ownerId: string, stationId: string, data: IUpdateStationRequestDTO): Promise<IStation>;
  /** Owner only, own station only. Refused while an admin has the station blocked. Returns the deleted id. */
  deleteStation(ownerId: string, stationId: string): Promise<string>;
  /** Owner only, own station only. A station that needs correction goes back to pending review as it is. Rejected stations are refused. */
  resubmitStation(ownerId: string, stationId: string): Promise<IStation>;
  /** Admin only (enforced by the route). Every station, or those in one review state. */
  listForReview(status?: ReviewStatus): Promise<(IStation & { ownerId: unknown })[]>;
  /** Public map: approved stations inside a box. Owners and contact details are not included. */
  listApprovedInBox(box: { west: number; south: number; east: number; north: number }): Promise<IStation[]>;
  /** Admin only. One station with its owner, for the review detail page. */
  getForReview(stationId: string): Promise<IStation & { ownerId: unknown }>;
  /** Admin only. One station owner and every station they listed, newest first. */
  getOwnerDetail(ownerId: string): Promise<{ owner: IUser; stations: IStation[] }>;
  /** Admin only. Hides the station from drivers, or shows it again. The owner is told either way. */
  setBlocked(stationId: string, blocked: boolean, reason?: string): Promise<IStation & { ownerId: unknown }>;
  /** Admin only. Approves, rejects or asks for a correction, and tells the owner. */
  reviewStation(stationId: string, data: IReviewStationRequestDTO): Promise<IStation>;
}
