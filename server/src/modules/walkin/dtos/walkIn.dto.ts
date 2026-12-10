import type { ConnectorType } from "../../station/models/station.model.js";
import type { WalkInStatus } from "../models/walkIn.model.js";

/** One walk-in as the driver sees it. */
export interface IWalkInDTO {
  id: string;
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
}

export interface IWalkInListDTO {
  walkIns: IWalkInDTO[];
}

export interface IWalkInWrapperDTO {
  walkIn: IWalkInDTO;
}
