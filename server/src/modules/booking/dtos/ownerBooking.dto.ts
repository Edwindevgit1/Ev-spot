import type { ICorrectionInfoDTO } from "../../payment/ownerPaymentView.js";
import type { BookingStatusDTO, ICancellationDTO, PaymentStatusDTO } from "./booking.dto.js";

/** One line of the owner's bookings list. */
export interface IOwnerBookingRowDTO {
  id: string;
  reference: string;
  customerName: string;
  carLabel: string;
  stationId: string;
  stationName: string;
  chargerId?: string;
  chargerType?: "AC" | "DC";
  startsAt: string;
  endsAt: string;
  amountPaise: number;
  paymentStatus: PaymentStatusDTO;
  status: BookingStatusDTO;
  /** True while the driver's late cancellation request waits for the owner. */
  cancellationRequested: boolean;
}

/** Everything the owner sees about one booking, in the four sections of the detail page. */
export interface IOwnerBookingDetailDTO {
  id: string;
  /** Whether the owner may correct the energy now (decided by the server), and the history of corrections. Owner only. */
  energyCorrection: ICorrectionInfoDTO;
  reference: string;
  status: BookingStatusDTO;
  /** The rejection reason, or who cancelled. */
  statusNote?: string;
  customer: { id: string; name: string; email: string; phone?: string };
  /** What the driver asked for: battery levels, and the estimate worked out from them. */
  charging: {
    socCurrent?: number;
    socTarget?: number;
    estimatedEnergyKwh: number;
    tariffPaisePerKwh: number;
    estimatedCostPaise: number;
    batteryKwh?: number;
  };
  /** The car as booked. Null for bookings made before cars were saved with them. */
  vehicle: { nickname: string; registrationNumber?: string; batteryKwh?: number; connectorType: string } | null;
  carLabel: string;
  booking: {
    stationId: string;
    stationName: string;
    stationCode?: string;
    chargerId?: string;
    chargerType?: "AC" | "DC";
    chargerConnector?: string;
    chargerPowerKw?: number;
    startsAt: string;
    endsAt: string;
    durationMinutes: number;
    energyKwh: number;
    bookedAt: string;
  };
  payment: {
    /** What the driver paid when booking: the booking fee. */
    amountPaise: number;
    bookingFeePaise: number;
    /** The estimated charging cost, before the energy delivered is known. */
    estimatedCostPaise: number;
    /** The station's price per kWh for this booking, in paise. */
    tariffPaisePerKwh: number;
    /** What was used and its price, charged to the driver after charging. Set once the session is completed. */
    consumedKwh?: number;
    consumedPaise?: number;
    /** What the driver still has to pay for the energy. Set while the booking is awaiting payment. */
    energyDuePaise?: number;
    energyPaymentTransactionId?: string;
    method: string;
    transactionId?: string;
    status: PaymentStatusDTO;
    refundStatus: "none" | "partial" | "full";
    refundedPaise: number;
    refundTransactionId?: string;
    /** What the station earned from this booking. */
    ownerEarnedPaise?: number;
  };
  /** The driver's late cancellation request and the decision on it. */
  cancellation?: ICancellationDTO;
  /** True while that request waits for the owner. */
  cancellationOpen: boolean;
  timeline: { confirmedAt?: string; startedAt?: string; completedAt?: string; rejectedAt?: string; cancelledAt?: string };
  issues: { kind: "charger_malfunction" | "other"; note: string; reportedAt: string }[];
}

export interface IOwnerBookingListDTO {
  bookings: IOwnerBookingRowDTO[];
}

export interface IOwnerBookingWrapperDTO {
  booking: IOwnerBookingDetailDTO;
}
