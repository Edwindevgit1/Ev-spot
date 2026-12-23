import type { ObjectId } from "bson";
import { Collection, type IRecord } from "../../../shared/db/documents";
import type { ConnectorType } from "../../station/station.types";
import { ENERGY_PAYMENT_DATES, ENERGY_PAYMENT_IDS, energyPaymentIndexes, type IEnergyPayment, type IEnergyPayout } from "../../payment/energyPayment.types";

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

/* Table `walk_in_sessions`. Owned by the walk-in module. */
export const WalkIn = new Collection<IWalkIn>({
  table: "walk_in_sessions",
  ids: ["userId", "ownerId", "stationId", "carId", ...ENERGY_PAYMENT_IDS],
  dates: ["requestedAt", "acceptedAt", "startedAt", "finishedAt", "completedAt", "writtenOffAt", "rejectedAt", "cancelledAt", "createdAt", "updatedAt", ...ENERGY_PAYMENT_DATES],
  uniques: [
    // One walk-in in progress per driver.
    { name: "walk_ins_active_key", fields: ["userId", "active"], where: "doc -> 'active' = 'true'" },
    // One walk-in per driver and request key, for good: a repeated or delayed request finds the walk-in it made.
    { name: "walk_ins_request_key", fields: ["userId", "clientRequestId"], where: "jsonb_typeof(doc -> 'clientRequestId') = 'string'" },
    // One charger, one session at a time.
    { name: "walk_ins_charger_key", fields: ["stationId", "chargerIndex"], where: "doc -> 'occupiesCharger' = 'true'" },
  ],
  indexes: [
    { name: "walk_ins_user", sql: "((doc ->> 'userId'), (doc ->> 'requestedAt'))" },
    { name: "walk_ins_station", sql: "((doc ->> 'stationId'), (doc ->> 'status'), (doc ->> 'requestedAt'))" },
    ...energyPaymentIndexes("walk_ins"),
  ],
  enums: { status: WALK_IN_STATUSES },
  required: ["userId", "ownerId", "stationId", "stationName", "carId", "carLabel", "carBatteryKwh", "carConnectorType", "tariffPaisePerKwh", "status", "requestedAt"],
  defaults: () => ({ active: true, occupiesCharger: false }),
  timestamps: true,
});
