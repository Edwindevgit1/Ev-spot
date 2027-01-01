import type { ObjectId } from "bson";
import type { IRecord } from "../../utils/types/record.type";
import type { ConnectorType } from "../../clients/station/station";
import type { IEnergyPayment, IEnergyPayout } from "../../energy-payments/domain/energy-payment";

/** AC or DC, as the charger is classed when the owner reserves it. */
export type WalkInChargerType = "AC" | "DC";

/**
 * requested: the driver is at the station and waits for a charger. accepted: a charger is reserved. charging: the
 * owner has the battery levels and the charge has started. awaiting_payment: charging is done, the driver can pay.
 * completed: paid. rejected: the station has no charger. cancelled: the driver left before charging started.
 */
export const WALK_IN_STATUSES = ["requested", "accepted", "charging", "awaiting_payment", "completed", "rejected", "cancelled", "written_off"] as const;
export type WalkInStatus = (typeof WALK_IN_STATUSES)[number];
/** Walk-ins still in progress. A driver can have one of these at a time. */
export const ACTIVE_WALK_IN_STATUSES: readonly WalkInStatus[] = ["requested", "accepted", "charging", "awaiting_payment"];

export interface IWalkIn extends IRecord {
  userId: ObjectId;
  ownerId: ObjectId;
  stationId: ObjectId;
  /** Copied when the driver asks, so the history reads right if the station or car changes. */
  stationName: string;
  stationCode?: string;
  carId: ObjectId;
  carLabel: string;
  carBatteryKwh: number;
  carConnectorType: ConnectorType;
  /** The driver's name when they asked, so the owner can check who is arriving. */
  driverName?: string;
  /** Set when the owner accepts: which charger of the station (its place in the connector list), and its id. */
  chargerIndex?: number;
  chargerId?: string;
  chargerConnector?: ConnectorType;
  chargerType?: WalkInChargerType;
  chargerPowerKw?: number;
  /** Battery levels the owner entered when charging started, in percent, and the energy they imply. */
  socCurrent?: number;
  socTarget?: number;
  energyKwh?: number;
  /** The station's price per kWh when the driver asked. */
  tariffPaisePerKwh: number;
  /** Set when the owner finishes: the energy delivered and its exact price. */
  consumedKwh?: number;
  consumedPaise?: number;
  paymentTransactionId?: string;
  ownerEarnedPaise?: number;
  /**
   * The caller's idempotency key for the request (the agent service sends one; the web app does not). Unique per driver
   * and kept for good, so a repeat of the request, however late, returns this walk-in instead of making another.
   */
  clientRequestId?: string;
  /** SHA-256 of the normalised station and car ids the key was first used with. A repeat must match it. */
  requestHash?: string;
  /** The driver's payment for the energy, and the owner's payout (Phase 7a; see payment/energyPayment.types.ts). Absent on a walk-in made before they existed: it is simply due while it is awaiting payment. */
  payment?: IEnergyPayment;
  payout?: IEnergyPayout;
  /** True while the walk-in is in progress. A unique index allows one per driver. */
  active: boolean;
  /** True while the walk-in holds a charger (accepted or charging). A unique index allows one per charger. */
  occupiesCharger: boolean;
  status: WalkInStatus;
  /** Place in the line while waiting for a charger (1 is next). Worked out when the walk-in is read; never stored. */
  queuePosition?: number;
  /** While it holds a charger: when the next booked slot on it starts. Worked out when read; never stored. */
  stopBy?: Date;
  /** When the station and driver were told to stop for that booking. */
  stopNoticeAt?: Date;
  /** The owner's reason for declining, or who cancelled. */
  statusNote?: string;
  requestedAt: Date;
  acceptedAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  completedAt?: Date;
  /** An admin closed the unpaid energy without payment (status written_off). */
  writtenOffAt?: Date;
  rejectedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
