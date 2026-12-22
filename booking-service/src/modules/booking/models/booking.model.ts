import { type Document, Schema, type Types } from "mongoose";
import { mirrored } from "../../mirror/mirrored";
import { CONNECTOR_TYPES, type ConnectorType } from "../../station/station.types";
import { ENERGY_PAYMENT_INDEXES, energyPaymentSchemaFields, type IEnergyPayment, type IEnergyPayout } from "../../payment/energyPayment.types";
import { defineModel } from "../../../shared/utils/defineModel";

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

/** A driver's request to cancel a confirmed booking within 3 hours of its slot. The owner decides. */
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

export interface IBooking extends Document {
  userId: Types.ObjectId;
  stationId: Types.ObjectId;
  /** The owner of the station, so they can be told about new requests. */
  ownerId?: Types.ObjectId;
  carId: Types.ObjectId;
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
  confirmedAt?: Date;
  startedAt?: Date;
  completedAt?: Date;
  /** An admin closed the unpaid energy without payment (status written_off). */
  writtenOffAt?: Date;
  rejectedAt?: Date;
  cancelledAt?: Date;
  issues: IBookingIssue[];
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `bookings`. Owned by the booking module. */
const bookingSchema = new Schema<IBooking>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    stationId: { type: Schema.Types.ObjectId, ref: "Station", required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    carId: { type: Schema.Types.ObjectId, ref: "Car", required: true },
    stationName: { type: String, required: true, maxlength: 80 },
    stationCode: { type: String, maxlength: 20 },
    carLabel: { type: String, required: true, maxlength: 120 },
    car: {
      type: new Schema(
        {
          nickname: { type: String, required: true },
          registrationNumber: { type: String },
          batteryKwh: { type: Number },
          connectorType: { type: String, enum: CONNECTOR_TYPES, required: true },
        },
        { _id: false },
      ),
    },
    chargerIndex: { type: Number, min: 0 },
    chargerId: { type: String, maxlength: 40 },
    chargerType: { type: String, enum: ["AC", "DC"] },
    chargerConnector: { type: String, enum: CONNECTOR_TYPES },
    chargerPowerKw: { type: Number },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    socCurrent: { type: Number, min: 0, max: 100 },
    socTarget: { type: Number, min: 0, max: 100 },
    energyKwh: { type: Number, required: true, min: 0 },
    tariffPaisePerKwh: { type: Number, min: 0 },
    bookingFeePaise: { type: Number, min: 0 },
    energyPaise: { type: Number, min: 0 },
    amountPaise: { type: Number, required: true, min: 0 },
    consumedKwh: { type: Number, min: 0 },
    consumedPaise: { type: Number, min: 0 },
    energyDuePaise: { type: Number, min: 0 },
    energyPaymentTransactionId: { type: String },
    refundedPaise: { type: Number, min: 0 },
    ownerEarnedPaise: { type: Number, min: 0 },
    cancellationRequest: {
      reason: { type: String, maxlength: 300 },
      requestedAt: { type: Date },
      decision: { type: String, enum: ["approved", "rejected"] },
      decidedAt: { type: Date },
      decisionNote: { type: String, maxlength: 300 },
      auto: { type: Boolean },
    },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true },
    paymentMethod: { type: String },
    paymentTransactionId: { type: String },
    refundTransactionId: { type: String },
    status: { type: String, enum: BOOKING_STATUSES, required: true },
    clientRequestId: { type: String, maxlength: 64 },
    requestHash: { type: String, maxlength: 64 },
    holdCycle: { type: Number, min: 0 },
    ...energyPaymentSchemaFields(),
    refundObligation: {
      type: new Schema(
        {
          state: { type: String, enum: ["pending", "done"], required: true },
          amountPaise: { type: Number, required: true, min: 1 },
          note: { type: String, required: true },
          attempts: { type: Number, default: 0, min: 0 },
          nextAttemptAt: { type: Date },
          claimToken: { type: String },
          lastAttemptAt: { type: Date },
          lastError: { type: String, maxlength: 200 },
        },
        { _id: false },
      ),
      required: false,
    },
    closureRefund: {
      type: new Schema(
        {
          state: { type: String, enum: ["pending", "done"], required: true },
          amountPaise: { type: Number, required: true, min: 1 },
          note: { type: String, required: true },
          attempts: { type: Number, default: 0, min: 0 },
          nextAttemptAt: { type: Date },
          lastAttemptAt: { type: Date },
          lastError: { type: String, maxlength: 200 },
        },
        { _id: false },
      ),
      required: false,
    },
    expiryFailure: {
      type: new Schema(
        {
          attempts: { type: Number, required: true, min: 0 },
          lastAttemptAt: { type: Date },
          nextAttemptAt: { type: Date },
          lastError: { type: String, maxlength: 200 },
        },
        { _id: false },
      ),
      required: false,
    },
    holdsSlot: { type: Boolean },
    statusNote: { type: String, maxlength: 500 },
    confirmedAt: { type: Date },
    startedAt: { type: Date },
    completedAt: { type: Date },
    writtenOffAt: { type: Date },
    rejectedAt: { type: Date },
    cancelledAt: { type: Date },
    issues: {
      type: [
        new Schema(
          {
            kind: { type: String, enum: ISSUE_KINDS, required: true },
            note: { type: String, required: true, maxlength: 500 },
            reportedAt: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true, collection: "bookings" },
);
// One booking per charger slot. Cancelled and rejected bookings give their slot back (holdsSlot is cleared), so they are left out.
bookingSchema.index({ stationId: 1, chargerIndex: 1, startsAt: 1 }, { unique: true, partialFilterExpression: { holdsSlot: true } });
// One driver, one car: a driver holds at most one active booking per start time, on any charger or station.
bookingSchema.index({ userId: 1, startsAt: 1 }, { unique: true, partialFilterExpression: { holdsSlot: true } });
// One booking per driver and idempotency key. Bookings made without a key are left out, so they are unaffected.
// The sweep finds refunds still owed. Only pending ones are indexed, so it stays tiny.
bookingSchema.index({ "refundObligation.nextAttemptAt": 1, _id: 1 }, { partialFilterExpression: { "refundObligation.state": "pending" } });
bookingSchema.index({ "closureRefund.nextAttemptAt": 1, _id: 1 }, { partialFilterExpression: { "closureRefund.state": "pending" } });
bookingSchema.index({ userId: 1, clientRequestId: 1 }, { unique: true, partialFilterExpression: { clientRequestId: { $type: "string" } } });
bookingSchema.index({ userId: 1, startsAt: -1 });
bookingSchema.index({ stationId: 1, createdAt: -1 });
// Finds pending bookings whose slot has begun (they are rejected and refunded).
bookingSchema.index({ status: 1, startsAt: 1 });
/* The sweeps' indexes (Phase 7a): attempts to resume, and payouts to apply. Partial, so a booking that has neither costs nothing. Declared here, not made by hand: Booking.syncIndexes() runs at startup and drops what the schema does not declare. */
for (const i of ENERGY_PAYMENT_INDEXES) bookingSchema.index(i.key, { partialFilterExpression: i.partial });

mirrored(bookingSchema);
export const Booking = defineModel<IBooking>("Booking", bookingSchema);
