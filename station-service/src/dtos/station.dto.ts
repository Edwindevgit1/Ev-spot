import type { ConnectorType, OwnerStatus, ProviderType, ReviewDecision, ReviewStatus, StationStatus } from "@/models/station/station.model";

export interface ICreateStationRequestDTO {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  providerType: ProviderType;
  /** Price per kWh in paise. */
  tariffPaisePerKwh?: number;
  status?: OwnerStatus;
}

export type IUpdateStationRequestDTO = Partial<ICreateStationRequestDTO>;

export interface IReviewStationRequestDTO {
  decision: ReviewDecision;
  note?: string;
}

export interface IStationResponseDTO {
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
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  reviewNote?: string;
  blocked: boolean;
  /** Why an admin blocked the station. Present only while it is blocked. */
  blockReason?: string;
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string;
}

/** One past decision and the note the owner was sent. */
export interface IReviewEntryDTO {
  decision: ReviewDecision;
  note?: string;
  reviewedAt: string;
}

/** The admin's view: the station plus who listed it. */
export interface IAdminStationResponseDTO extends IStationResponseDTO {
  owner: { id: string; name: string; email: string; phone?: string; blocked: boolean };
  /** Every decision so far, newest first. */
  reviewHistory: IReviewEntryDTO[];
}

/** An owner's details and every station they listed, for the admin owner page. */
export interface IOwnerDetailResponseDTO {
  owner: {
    id: string;
    name: string;
    email: string;
    phone?: string;
    ownerStatus: "pending" | "approved" | "rejected";
    blocked: boolean;
    createdAt: string;
  };
  stations: IStationResponseDTO[];
}

/** What the server's copy holds. It is sent whole on every change, with its version. */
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

export type IStationSyncRequestDTO = { version: number } & ({ station: IStationCopyDTO } | { deletedId: string });
