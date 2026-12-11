import type { ConnectorType } from "../../station/models/station.model.js";
import type { IChargingInfoDTO, IPaymentInfoDTO } from "../../payment/sessionStatus.dto.js";
import type { WalkInStatus } from "../models/walkIn.model.js";

/** One walk-in as the driver sees it. */
export interface IWalkInDTO {
  id: string;
  /** The idempotency key the walk-in was requested with, when there was one (the agent service matches on it). */
  clientRequestId?: string;
  active: boolean;
  status: WalkInStatus;
  stationId: string;
  stationName: string;
  stationCode?: string;
  carLabel: string;
  chargerId?: string;
  chargerConnector?: ConnectorType;
  chargerType?: "AC" | "DC";
  chargerPowerKw?: number;
  socCurrent?: number;
  socTarget?: number;
  energyKwh?: number;
  tariffPaisePerKwh: number;
  /** The exact energy and price, once the station has finished the session. */
  consumedKwh?: number;
  consumedPaise?: number;
  statusNote?: string;
  requestedAt: string;
  acceptedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  completedAt?: string;
  rejectedAt?: string;
  cancelledAt?: string;
  /** The payment for the energy, worked out by the server (Phase 7b). */
  payment: IPaymentInfoDTO;
  /** What the station has recorded about the charging. Not live data: see IChargingInfoDTO. */
  charging: IChargingInfoDTO;
}

export interface IWalkInListDTO {
  walkIns: IWalkInDTO[];
}

export interface IWalkInWrapperDTO {
  walkIn: IWalkInDTO;
  /** Only when the request carried a clientRequestId: true when the walk-in was made by an earlier request with that key. */
  replayed?: boolean;
}
