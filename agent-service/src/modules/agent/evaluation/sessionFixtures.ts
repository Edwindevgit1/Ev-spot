/*
 * Fixed EV Spot answers for the Phase 7c evaluation: the driver-facing booking and walk-in DTOs (as the EV Spot server sends them,
 * Phase 7b), one fixture per situation. Read through the real EvSpotApi, so the evaluation exercises the same parsing as production.
 */
const BASE_BOOKING = {
  id: "64b0000000000000000000b1",
  reference: "BK-2001",
  stationId: "64b0000000000000000000d1",
  stationName: "Marine Drive Hub",
  startsAt: "2026-12-11T04:30:00.000Z",
  endsAt: "2026-12-11T05:30:00.000Z",
  bookedAt: "2026-12-10T09:00:00.000Z",
  socCurrent: 20,
  socTarget: 80,
  energyKwh: 10,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 5000,
  estimatedCostPaise: 17_000,
  amountPaise: 5000,
  refundedPaise: 0,
  paymentStatus: "paid",
};
const BASE_WALK_IN = {
  id: "64b0000000000000000000a1",
  active: true,
  stationId: "64b0000000000000000000d2",
  stationName: "Kaloor Budget",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-11T04:00:00.000Z",
};
const pay = (over: object = {}) => ({ status: "unpaid", amountDuePaise: 12_000, amountPaidPaise: 12_000, revision: 0, amountBasis: "owner_entered", ...over });
const STARTED = "2026-12-11T05:00:00.000Z";
const FINISHED = "2026-12-11T06:00:00.000Z";
const stationEstimate = { startSocPercent: 20, targetSocPercent: 80, energyKwh: 10, source: "station_reported_estimate" };

export interface SessionFixture {
  bookings: object[];
  walkIns: object[];
  /** The EV Spot read fails with this (a timeout), instead of answering. */
  unavailable?: true;
}

export const SESSION_FIXTURES = {
  /** A walk-in whose charging finished and whose energy is not paid. */
  unpaid_walk_in_finished: {
    bookings: [],
    walkIns: [
      {
        ...BASE_WALK_IN,
        status: "awaiting_payment",
        payment: pay(),
        charging: { state: "finished", startedAt: STARTED, finishedAt: FINISHED, estimate: stationEstimate, delivered: { energyKwh: 9.5, source: "owner_entered" } },
      },
    ],
  },
  /** A booking that finished and was paid. */
  paid_booking_finished: {
    bookings: [
      {
        ...BASE_BOOKING,
        status: "completed",
        payment: pay({ status: "paid", amountDuePaise: 0, amountPaidPaise: 11_400 }),
        charging: {
          state: "finished",
          startedAt: STARTED,
          estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 10, source: "booking_request_estimate" },
          delivered: { energyKwh: 9.5, source: "owner_entered" },
        },
      },
    ],
    walkIns: [],
  },
  /** A walk-in closed by EV Spot support. */
  written_off_walk_in: {
    bookings: [],
    walkIns: [
      {
        ...BASE_WALK_IN,
        status: "written_off",
        payment: pay({ status: "written_off", amountDuePaise: 0, amountPaidPaise: 0, amountWrittenOffPaise: 12_000 }),
        charging: { state: "finished", startedAt: STARTED, finishedAt: FINISHED, delivered: { energyKwh: 10, source: "owner_entered" } },
      },
    ],
  },
  /** A booking whose payment is being processed. */
  processing_booking: {
    bookings: [
      {
        ...BASE_BOOKING,
        status: "awaiting_payment",
        payment: pay({ status: "processing" }),
        charging: {
          state: "finished",
          startedAt: STARTED,
          estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 10, source: "booking_request_estimate" },
          delivered: { energyKwh: 10, source: "owner_entered" },
        },
      },
    ],
    walkIns: [],
  },
  /** A confirmed booking nothing has happened to yet. */
  not_started_booking: {
    bookings: [{ ...BASE_BOOKING, status: "confirmed", payment: pay({ status: "not_due", amountDuePaise: 0, amountPaidPaise: 0 }), charging: { state: "not_started" } }],
    walkIns: [],
  },
  /** A walk-in charging now: an estimate, no delivered energy yet. */
  charging_walk_in: {
    bookings: [],
    walkIns: [
      {
        ...BASE_WALK_IN,
        status: "charging",
        payment: pay({ status: "not_due", amountDuePaise: 0, amountPaidPaise: 0 }),
        charging: { state: "charging", startedAt: STARTED, estimate: stationEstimate },
      },
    ],
  },
  /** Values this service has never heard of. */
  unknown_values_walk_in: {
    bookings: [],
    walkIns: [
      {
        ...BASE_WALK_IN,
        status: "awaiting_payment",
        payment: pay({ status: "chargeback_review" }),
        charging: { state: "throttled", startedAt: STARTED, estimate: { ...stationEstimate, source: "meter_telemetry_v2" } },
      },
    ],
  },
  /** One of each, newest first: a walk-in unpaid, a booking paid. */
  both_kinds: {
    bookings: [
      {
        ...BASE_BOOKING,
        status: "completed",
        payment: pay({ status: "paid", amountDuePaise: 0, amountPaidPaise: 11_400 }),
        charging: { state: "finished", startedAt: STARTED, estimate: { energyKwh: 10, source: "booking_request_estimate" }, delivered: { energyKwh: 9.5, source: "owner_entered" } },
      },
    ],
    walkIns: [
      {
        ...BASE_WALK_IN,
        status: "awaiting_payment",
        payment: pay(),
        charging: { state: "finished", startedAt: STARTED, finishedAt: FINISHED, estimate: stationEstimate, delivered: { energyKwh: 9.5, source: "owner_entered" } },
      },
    ],
  },
  /** EV Spot cannot be read. */
  unavailable: { bookings: [], walkIns: [], unavailable: true },
} satisfies Record<string, SessionFixture>;
export type SessionFixtureName = keyof typeof SESSION_FIXTURES;
