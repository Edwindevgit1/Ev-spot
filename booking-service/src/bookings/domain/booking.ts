import type { ObjectId } from "bson";
import type { IRecord } from "../../utils/types/record.type";
import type { ConnectorType } from "../../clients/station/station";
import type { IEnergyPayment, IEnergyPayout } from "../../energy-payments/domain/energy-payment";

/**
 * pending: waiting for the owner. confirmed: accepted. ongoing: charging now. awaiting_payment: charging is done and the
 * driver has been asked to pay for the energy. completed: paid, done. cancelled: by the driver. rejected: by the owner
 * (or not answered in time).
 */
export const BOOKING_STATUSES = ["pending", "confirmed", "ongoing", "awaiting_payment", "completed", "cancelled", "rejected", "written_off"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
/** paid: nothing returned. partially_refunded: some returned (unused energy, or energy without the fee). refunded: everything returned. */
export const PAYMENT_STATUSES = ["paid", "partially_refunded", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const ISSUE_KINDS = ["charger_malfunction", "other"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

/** The car as it was when booked, so the owner's view stays right if the driver edits or removes it. */
export interface IBookingCar {
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}

/** A driver's request to cancel a confirmed booking within 2 hours of its slot. The owner decides. */
export interface ICancellationRequest {
  reason?: string;
  requestedAt?: Date;
  decision?: "approved" | "rejected";
  decidedAt?: Date;
  decisionNote?: string;
  /** True when nobody answered before the slot started and it was approved automatically. */
  auto?: boolean;
}

export interface IBookingIssue {
  kind: IssueKind;
  note: string;
  reportedAt: Date;
}

export interface IBooking extends IRecord {
  userId: ObjectId;
  stationId: ObjectId;
  /** The owner of the station, so they can be told about new requests. */
  ownerId?: ObjectId;
  carId: ObjectId;
  /** Copied when booked, so the history still reads correctly if the station or car changes or is removed. */
  stationName: string;
  stationCode?: string;
  carLabel: string;
  car?: IBookingCar;
  /** Which charger (connector) of the station: its place in the station's connector list. */
  chargerIndex?: number;
  /** Station code plus a number, e.g. EVS-000001-C2. */
  chargerId?: string;
  chargerType?: "AC" | "DC";
  chargerConnector?: ConnectorType;
  chargerPowerKw?: number;
  startsAt: Date;
  endsAt: Date;
  /** The driver's battery level when booking and the level they want, in percent. */
  socCurrent?: number;
  socTarget?: number;
  /** The estimated energy needed: battery capacity × (target − current) ÷ 100. The final charge is on the energy actually delivered. */
  energyKwh: number;
  /** The station's price per kWh when booked, in paise. Later tariff changes do not touch this booking. */
  tariffPaisePerKwh?: number;
  /** Fixed fee for reserving the slot. */
  bookingFeePaise?: number;
  /** Energy paid up front: energyKwh at the rate. */
  energyPaise?: number;
  /** Everything paid up front: the booking fee plus the energy. */
  amountPaise: number;
  /** Set when the owner completes the session: what was actually used and its price. */
  consumedKwh?: number;
  consumedPaise?: number;
  /** What the driver still has to pay for the energy while the booking is awaiting payment. */
  energyDuePaise?: number;
  /** The wallet transaction that paid for the energy. */
  energyPaymentTransactionId?: string;
  /** Total returned to the driver so far, and what the station kept or earned from this booking. */
  refundedPaise?: number;
  ownerEarnedPaise?: number;
  cancellationRequest?: ICancellationRequest;
  paymentStatus: PaymentStatus;
  paymentMethod?: string;
  /** The wallet transaction that paid for the booking, and the one that refunded it. */
  paymentTransactionId?: string;
  refundTransactionId?: string;
  status: BookingStatus;
  /**
   * The caller's idempotency key for this booking (optional; set by the agent service). Unique per driver. Sending the same
   * key again with the same request returns this booking instead of making another and never takes the fee twice.
   */
  clientRequestId?: string;
  /** Fingerprint of the request that created it, so the same key with different details is refused. */
  requestHash?: string;
  /**
   * Which fee this booking is funded by: the cycle (how many times the fee for this key was given back and taken again) of
   * the wallet entry when the fee was taken. With the key it names this booking's own hold, so a released hold from an
   * earlier cycle of a reused key can never be mistaken for the current booking's, and the other way round.
   */
  holdCycle?: number;
  /**
   * A refund this booking's closure owes the driver, written in the same update as the closure itself, so a crash between the
   * closure and the wallet credit cannot lose it. pending: still to be applied (the periodic sweep retries it). done: the
   * fee is back. Absent: the closure owes nothing (not required), or the booking is not keyed. `nextAttemptAt` is when the
   * sweep may try it next (a failed attempt pushes it out, with growing delay), so one stuck refund cannot hold up the others.
   */
  /**
   * The driver's payment for the energy, and the owner's payout for the session (Phase 7a; see payment/energyPayment.types.ts).
   * Both are absent on a booking made before they existed: it is simply due while it is awaiting payment.
   */
  payment?: IEnergyPayment;
  payout?: IEnergyPayout;
  refundObligation?: { state: "pending" | "done"; amountPaise: number; note: string; attempts?: number; nextAttemptAt?: Date; claimToken?: string; lastAttemptAt?: Date; lastError?: string };
  /**
   * The same promise for money the key's wallet entry does not track: the refund owed by the closure or completion of an
   * unkeyed booking, or of unused energy an older booking paid up front. Written in the same update as that change and
   * applied once, by a wallet marker (see BookingService.settleClosureRefund). A field of its own, so an older server never
   * mistakes it for a keyed fee. Absent on everything closed before it existed: nothing is ever paid for those.
   */
  closureRefund?: { state: "pending" | "done"; amountPaise: number; note: string; attempts?: number; nextAttemptAt?: Date; lastAttemptAt?: Date; lastError?: string };
  /** Set only when closing an unanswered booking failed: it is tried again after a delay. See BookingService.expireStale. */
  expiryFailure?: { attempts: number; lastAttemptAt?: Date; nextAttemptAt?: Date; lastError?: string };
  /** True while the booking keeps its charger slot (pending, confirmed, ongoing, completed). */
  holdsSlot?: boolean;
  /** The rejection reason, or who cancelled. */
  statusNote?: string;
  /** Set when the driver moved the booking to another slot (allowed once): when, and the slot it had before. */
  rescheduledAt?: Date;
  rescheduledFrom?: Date;
  confirmedAt?: Date;
  startedAt?: Date;
  /** When the station and driver were told to stop for the next booking. */
  stopNoticeAt?: Date;
  /** Booked when the slot was already running. */
  bookedLate?: boolean;
  completedAt?: Date;
  /** An admin closed the unpaid energy without payment (status written_off). */
  writtenOffAt?: Date;
  rejectedAt?: Date;
  cancelledAt?: Date;
  issues: IBookingIssue[];
  createdAt: Date;
  updatedAt: Date;
}
