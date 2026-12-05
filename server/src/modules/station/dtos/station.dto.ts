import type { ConnectorType, ProviderType, ReviewStatus, StationStatus } from "../models/station.model.js";

export interface ICreateStationRequestDTO {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  providerType: ProviderType;
  status?: StationStatus;
}

export type IUpdateStationRequestDTO = Partial<ICreateStationRequestDTO>;

export type ReviewDecision = Exclude<ReviewStatus, "pending">;

export interface IReviewStationRequestDTO {
  decision: ReviewDecision;
  note?: string;
}

export interface IStationResponseDTO {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  status: StationStatus;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string;
}

/** A station as a driver's map shows it. */
export interface IPublicStationDTO {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  status: StationStatus;
}

/** The admin's view: the station plus who listed it. */
export interface IAdminStationResponseDTO extends IStationResponseDTO {
  owner: { name: string; email: string; phone?: string };
}

export interface IStationListResponseDTO {
  stations: IStationResponseDTO[];
}

export interface IAdminStationListResponseDTO {
  stations: IAdminStationResponseDTO[];
}

export interface IAdminStationResponseWrapperDTO {
  station: IAdminStationResponseDTO;
}

export interface IStationResponseWrapperDTO {
  station: IStationResponseDTO;
}
