import type { CollectionSpec } from "../../../../../database/collection";
import { ENERGY_PAYMENT_DATES, ENERGY_PAYMENT_IDS, energyPaymentIndexes } from "../../../../../energy-payments/infrastructure/persistence/relational/entities/energy-payment.fields";
import { BOOKING_STATUSES, PAYMENT_STATUSES } from "../../../../domain/booking";

/* Table `bookings`. Owned by the booking module. */
const HOLDS_SLOT = "doc -> 'holdsSlot' = 'true'";

export const bookingEntity: CollectionSpec = {
  table: "bookings",
  ids: ["userId", "stationId", "ownerId", "carId", ...ENERGY_PAYMENT_IDS],
  dates: [
    "startsAt",
    "endsAt",
    "cancellationRequest.requestedAt",
    "cancellationRequest.decidedAt",
    "refundObligation.nextAttemptAt",
    "refundObligation.lastAttemptAt",
    "closureRefund.nextAttemptAt",
    "closureRefund.lastAttemptAt",
    "expiryFailure.nextAttemptAt",
    "expiryFailure.lastAttemptAt",
    "rescheduledAt",
    "rescheduledFrom",
    "confirmedAt",
    "startedAt",
    "stopNoticeAt",
    "completedAt",
    "writtenOffAt",
    "rejectedAt",
    "cancelledAt",
    "issues.reportedAt",
    "voidedRequest.at",
    "createdAt",
    "updatedAt",
    ...ENERGY_PAYMENT_DATES,
  ],
  uniques: [
    // One booking per charger slot. Cancelled and rejected bookings give their slot back (holdsSlot is cleared).
    { name: "bookings_slot_key", fields: ["stationId", "chargerIndex", "startsAt"], where: HOLDS_SLOT },
    // One driver, one car: a driver holds at most one active booking per start time, on any charger or station.
    { name: "bookings_driver_hour_key", fields: ["userId", "startsAt"], where: HOLDS_SLOT },
    // One booking per driver and idempotency key. Bookings made without a key are left out.
    { name: "bookings_request_key", fields: ["userId", "clientRequestId"], where: "jsonb_typeof(doc -> 'clientRequestId') = 'string'" },
  ],
  indexes: [
    // The sweeps find refunds still owed. Only pending ones are indexed, so it stays tiny.
    { name: "bookings_refund_due", sql: "((doc #>> '{refundObligation,nextAttemptAt}'), id) WHERE doc #> '{refundObligation,state}' = '\"pending\"'" },
    { name: "bookings_closure_due", sql: "((doc #>> '{closureRefund,nextAttemptAt}'), id) WHERE doc #> '{closureRefund,state}' = '\"pending\"'" },
    { name: "bookings_user", sql: "((doc ->> 'userId'), (doc ->> 'startsAt'))" },
    { name: "bookings_station", sql: "((doc ->> 'stationId'), (doc ->> 'createdAt'))" },
    // Finds pending bookings whose slot has begun (they are rejected and refunded).
    { name: "bookings_status", sql: "((doc ->> 'status'), (doc ->> 'startsAt'))" },
    ...energyPaymentIndexes("bookings"),
  ],
  enums: { status: BOOKING_STATUSES, paymentStatus: PAYMENT_STATUSES },
  required: ["userId", "stationId", "carId", "stationName", "carLabel", "startsAt", "endsAt", "energyKwh", "amountPaise", "paymentStatus", "status"],
  defaults: () => ({ issues: [] }),
  timestamps: true,
};
