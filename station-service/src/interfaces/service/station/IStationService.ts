import type { ICreateStationRequestDTO, IReviewStationRequestDTO, IUpdateStationRequestDTO } from "@/dtos/station.dto";
import type { IAccount } from "@/interfaces/service/clients/IUserServiceClient";
import type { IStation, ReviewStatus } from "@/models/station/station.model";

/** A station and the account that listed it. */
export interface IStationWithOwner {
  station: IStation;
  owner: IAccount | undefined;
}

export interface IStationService {
  listMine(ownerId: string): Promise<IStation[]>;
  addStation(ownerId: string, data: ICreateStationRequestDTO): Promise<IStation>;
  updateStation(ownerId: string, stationId: string, data: IUpdateStationRequestDTO): Promise<IStation>;
  /** Returns the id of the deleted station. */
  deleteStation(ownerId: string, stationId: string): Promise<string>;
  resubmitStation(ownerId: string, stationId: string): Promise<IStation>;
  listForReview(status?: ReviewStatus): Promise<IStationWithOwner[]>;
  getForReview(stationId: string): Promise<IStationWithOwner>;
  getOwnerDetail(ownerId: string): Promise<{ owner: IAccount; stations: IStation[] }>;
  reviewStation(stationId: string, data: IReviewStationRequestDTO): Promise<IStationWithOwner>;
  setBlocked(stationId: string, blocked: boolean, reason?: string): Promise<IStationWithOwner>;
}
