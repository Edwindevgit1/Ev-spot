import type { EnergyCorrectionInfo } from "../../payment/types/payment.types";
import type { CarConnectorType } from "../../car/constants/connectors";
import type { ChargingInfo, PaymentInfo } from "../../../types/sessionStatus.types";

/** A charging station's charger, as the owner lists it. */
export interface StationConnector {
  type: CarConnectorType;
  powerKw?: number;
}

export type WalkInStatus = "requested" | "accepted" | "charging" | "awaiting_payment" | "completed" | "rejected" | "cancelled" | "written_off";

/** A walk-in as the driver sees it. Money is in paise. */
export interface WalkIn {
  /** The next booked slot on the reserved charger: the walk-in has to stop by then. */
  stopBy?: string;
  id: string;
  /** True while the walk-in is in progress. */
  active: boolean;
  status: WalkInStatus;
  /** Place in the line while waiting for a charger (1 is next). */
  queuePosition?: number;
  stationId: string;
  stationName: string;
  stationCode?: string;
  carLabel: string;
  chargerId?: string;
  chargerConnector?: CarConnectorType;
  chargerPowerKw?: number;
  socCurrent?: number;
  socTarget?: number;
  /** The estimate from the battery levels, while charging. */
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
  /** The payment for the energy, worked out by the server. Always sent by this server; optional so an older one still parses. */
  payment?: PaymentInfo;
  /** What the station has recorded about the charging (not live data). */
  charging?: ChargingInfo;
}

export interface StationConnector {
  type: CarConnectorType;
  powerKw?: number;
}

/** One row in the owner's walk-in list. */
export interface OwnerWalkInRow {
  id: string;
  reference: string;
  status: WalkInStatus;
  /** Place in the line while waiting for a charger (1 is next). */
  queuePosition?: number;
  active: boolean;
  stationId: string;
  stationName: string;
  carLabel: string;
  chargerId?: string;
  requestedAt: string;
  consumedKwh?: number;
  consumedPaise?: number;
}

/** One walk-in in full, for the owner's detail page. Same sections as a booking. */
export interface OwnerWalkInDetail {
  /** The next booked slot on the reserved charger: the walk-in has to stop by then. */
  stopBy?: string;
  id: string;
  /** Whether the server would accept an energy correction now, and the corrections made so far. */
  energyCorrection?: EnergyCorrectionInfo;
  reference: string;
  active: boolean;
  status: WalkInStatus;
  /** Place in the line while waiting for a charger (1 is next). */
  queuePosition?: number;
  statusNote?: string;
  customer: { id: string; name: string; phone?: string; email?: string };
  carLabel: string;
  vehicle: { nickname: string; registrationNumber?: string; connectorType: CarConnectorType; batteryKwh: number };
  station: { id: string; name: string; code?: string; connectors: StationConnector[] };
  /** Set once the owner has reserved a charger. */
  charger?: { id: string; type?: "AC" | "DC"; connector?: CarConnectorType; powerKw?: number };
  charging: { socCurrent?: number; socTarget?: number; energyKwh?: number; tariffPaisePerKwh: number; estimatedCostPaise?: number };
  payment: { consumedKwh?: number; consumedPaise?: number; paid: boolean; ownerEarnedPaise?: number };
  timeline: { requestedAt: string; acceptedAt?: string; startedAt?: string; finishedAt?: string; completedAt?: string; rejectedAt?: string; cancelledAt?: string };
}

export const WALK_IN_STATUS_LABEL: Record<WalkInStatus, string> = {
  requested: "Waiting for a charger",
  accepted: "Charger reserved",
  charging: "Charging",
  awaiting_payment: "Awaiting payment",
  completed: "Completed",
  rejected: "Declined",
  cancelled: "Cancelled",
  written_off: "Closed by support",
};

/** Statuses where something is still to happen. */
export const ACTIVE_STATUSES: readonly WalkInStatus[] = ["requested", "accepted", "charging", "awaiting_payment"];
