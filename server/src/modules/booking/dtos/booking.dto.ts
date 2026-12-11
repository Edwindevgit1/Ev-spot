import type { IChargingInfoDTO, IPaymentInfoDTO } from "../../payment/sessionStatus.dto.js";

export interface IQuoteDTO {
  /** The driver's car and what they asked for. */
  batteryKwh: number;
  socCurrent: number;
  socTarget: number;
  /** The estimated energy needed: battery × (target − current) ÷ 100. An estimate, before charging losses. */
  energyKwh: number;
  /** The station's price per kWh, in paise. */
  tariffPaisePerKwh: number;
  /** The estimated charging cost: energy × tariff. The final cost is on the energy actually delivered. */
  estimatedCostPaise: number;
  /** About how long that takes at this charger, in minutes. Absent when the charger's power is not stated. */
  estimatedMinutes?: number;
  /** The fixed fee for reserving the slot, paid when booking. */
  bookingFeePaise: number;
  /** What is paid now: only the booking fee. */
  amountPaise: number;
  /** The charger the price is for: its place in the station's connector list, and its ID. */
  chargerIndex: number;
  chargerId: string;
}

export type BookingStatusDTO = "pending" | "confirmed" | "ongoing" | "awaiting_payment" | "completed" | "cancelled" | "rejected" | "written_off";
export type PaymentStatusDTO = "paid" | "partially_refunded" | "refunded";

/** A late cancellation request and what the owner decided. */
export interface ICancellationDTO {
  reason: string;
  requestedAt: string;
  decision?: "approved" | "rejected";
  decidedAt?: string;
  decisionNote?: string;
  /** True when nobody answered before the slot began and it was approved automatically. */
  auto?: boolean;
}

export interface IBookingDTO {
  id: string;
  /** Short booking ID shown to the driver, e.g. BKG-1A2B3C4D. */
  reference: string;
  /** The driver's own idempotency key, when the booking was made with one. Lets a client that lost the answer find its booking. */
  clientRequestId?: string;
  stationId: string;
  stationName: string;
  stationCode?: string;
  carLabel: string;
  chargerId?: string;
  chargerType?: "AC" | "DC";
  startsAt: string;
  endsAt: string;
  bookedAt: string;
  /** Battery level when booking and the level wanted, in percent. */
  socCurrent?: number;
  socTarget?: number;
  /** The estimated energy needed. */
  energyKwh: number;
  /** The station's price per kWh when booked, in paise. */
  tariffPaisePerKwh: number;
  bookingFeePaise: number;
  /** The estimated charging cost: estimated energy × tariff. */
  estimatedCostPaise: number;
  /** Paid when booking: the booking fee. */
  amountPaise: number;
  /** What was used, and its price, once the session is completed. */
  consumedKwh?: number;
  consumedPaise?: number;
  /** What the driver has to pay now, while the booking is awaiting payment. */
  energyDuePaise?: number;
  /** Total returned to the driver so far. */
  refundedPaise: number;
  paymentStatus: PaymentStatusDTO;
  status: BookingStatusDTO;
  /** The rejection reason, or who cancelled. */
  statusNote?: string;
  /** Until this moment a confirmed booking can be cancelled freely. After it, the owner must approve. */
  freeCancelUntil: string;
  cancellation?: ICancellationDTO;
  /** The payment for the energy, worked out by the server (Phase 7b). */
  payment: IPaymentInfoDTO;
  /** What the station has recorded about the charging. Not live data: see IChargingInfoDTO. */
  charging: IChargingInfoDTO;
}

export interface IBookingListDTO {
  bookings: IBookingDTO[];
}

export interface IBookingWrapperDTO {
  booking: IBookingDTO;
}

/** POST /bookings. `replayed` is present only when the request carried a clientRequestId: true when it returned the earlier booking. */
/** POST /bookings/requests/:clientRequestId/close. Only `closed` proves no booking exists or can be made under the key. */
export interface IBookingRequestCloseDTO {
  outcome: "closed" | "created" | "in_progress" | "unprovable";
  booking?: IBookingDTO;
}

export interface IBookingCreatedDTO extends IBookingWrapperDTO {
  replayed?: boolean;
}

/** GET /bookings/slots: one day's bookable slots at a station, per charger that fits the car. */
export interface ISlotListDTO {
  stationId: string;
  /** The IST date the slots are for, YYYY-MM-DD ("today" and "tomorrow" are resolved to it). */
  date: string;
  timeZone: "Asia/Kolkata";
  slotMinutes: number;
  /** When this was worked out. Booking re-checks the slot, so a slot taken since then is refused with SLOT_TAKEN. */
  checkedAt: string;
  chargers: {
    chargerIndex: number;
    /** Station code plus the charger number, e.g. EVS-000001-C2. */
    chargerId: string;
    connectorType: string;
    powerKw?: number;
    current: "AC" | "DC";
    slots: { startsAt: string; endsAt: string }[];
    excluded: { past: number; beyondWindow: number; booked: number; driverBusy: number };
  }[];
}
