import type { ConnectorType, ProviderType, ReviewStatus, StationStatus } from "../models/station.model.js";

/** A station as a driver's map shows it. */
export interface IPublicStationDTO {
  id: string;
  code?: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  /** What the station charges per kWh, in paise. */
  tariffPaisePerKwh: number;
  status: StationStatus;
}

/** What the station service sends: the whole station on every change, or the id of a deleted one. */
export interface IStationCopyDTO {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  tariffPaisePerKwh?: number;
  status: StationStatus;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  reviewNote: string;
  reviewedAt?: string;
  blocked: boolean;
  blockReason: string;
  createdAt: string;
  updatedAt: string;
}

export type IStationSyncRequestDTO = { version: number } & ({ station: IStationCopyDTO; deletedId?: undefined } | { deletedId: string; station?: undefined });
