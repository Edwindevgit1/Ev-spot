import type { ICorrectionInfoDTO } from "../../payment/ownerPaymentView.js";
import type { ConnectorType, IStationConnector } from "../../station/models/station.model.js";
import type { WalkInStatus } from "../models/walkIn.model.js";

/** One row in the owner's walk-in list. */
export interface IOwnerWalkInRowDTO {
  id: string;
  reference: string;
  status: WalkInStatus;
  active: boolean;
  stationId: string;
  stationName: string;
  carLabel: string;
  chargerId?: string;
  requestedAt: string;
  consumedKwh?: number;
  consumedPaise?: number;
}

/** One walk-in in full, as the owner's detail page shows it. Same sections as a booking. */
export interface IOwnerWalkInDetailDTO {
  id: string;
  /** Whether the owner may correct the energy now (decided by the server), and the history of corrections. Owner only. */
  energyCorrection: ICorrectionInfoDTO;
  reference: string;
  active: boolean;
  status: WalkInStatus;
  statusNote?: string;
  customer: { id: string; name: string; phone?: string; email?: string };
  carLabel: string;
  vehicle: { nickname: string; registrationNumber?: string; connectorType: ConnectorType; batteryKwh: number };
  station: { id: string; name: string; code?: string; connectors: IStationConnector[] };
  /** Set once the owner has reserved a charger. */
  charger?: { id: string; type?: "AC" | "DC"; connector?: ConnectorType; powerKw?: number };
  charging: { socCurrent?: number; socTarget?: number; energyKwh?: number; tariffPaisePerKwh: number; estimatedCostPaise?: number };
  payment: { consumedKwh?: number; consumedPaise?: number; paid: boolean; ownerEarnedPaise?: number };
  timeline: {
    requestedAt: string;
    acceptedAt?: string;
    startedAt?: string;
    finishedAt?: string;
    completedAt?: string;
    rejectedAt?: string;
    cancelledAt?: string;
  };
}

export interface IOwnerWalkInListDTO {
  walkIns: IOwnerWalkInRowDTO[];
}

export interface IOwnerWalkInDetailWrapperDTO {
  walkIn: IOwnerWalkInDetailDTO;
}
