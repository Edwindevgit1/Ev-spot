import { API_ROUTES } from "../../../constants/apiRoutes";
import type { EnergyCorrectionInfo } from "../../payment/types/payment.types";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { BookingStatus, Cancellation, PaymentStatus } from "./booking.service";

/** One line of the owner's bookings list. */
export interface OwnerBookingRow {
  /** The slot it had before the driver rescheduled it. */
  rescheduledFrom?: string;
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
  paymentStatus: PaymentStatus;
  status: BookingStatus;
  /** True while the driver's late cancellation request waits for the owner. */
  cancellationRequested: boolean;
}

export type IssueKind = "charger_malfunction" | "other";

/** Everything about one booking, in the four sections of the detail page. */
export interface OwnerBookingDetail {
  /** The slot it had before the driver rescheduled it. */
  rescheduledFrom?: string;
  id: string;
  /** Whether the server would accept an energy correction now, and the corrections made so far. */
  energyCorrection?: EnergyCorrectionInfo;
  reference: string;
  status: BookingStatus;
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
  /** The car as booked. Null for bookings made before cars were kept with them. */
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
    /** What was used and its price. Set once the session is completed. */
    consumedKwh?: number;
    consumedPaise?: number;
    /** What the driver still has to pay for the energy. Set while the booking is awaiting payment. */
    energyDuePaise?: number;
    energyPaymentTransactionId?: string;
    method: string;
    transactionId?: string;
    status: PaymentStatus;
    refundStatus: "none" | "partial" | "full";
    refundedPaise: number;
    refundTransactionId?: string;
    /** What the station earned from this booking. */
    ownerEarnedPaise?: number;
  };
  cancellation?: Cancellation;
  /** True while the driver's late cancellation request waits for the owner. */
  cancellationOpen: boolean;
  timeline: { confirmedAt?: string; startedAt?: string; completedAt?: string; rejectedAt?: string; cancelledAt?: string };
  issues: { kind: IssueKind; note: string; reportedAt: string }[];
}

type Detail = ApiEnvelope<{ booking: OwnerBookingDetail }>;

export const getOwnerBookings = async (): Promise<OwnerBookingRow[]> => {
  const res = await api.get<ApiEnvelope<{ bookings: OwnerBookingRow[] }>>(API_ROUTES.OWNER_BOOKINGS);
  return res.data.data!.bookings;
};

export const getOwnerBooking = async (id: string): Promise<OwnerBookingDetail> => {
  const res = await api.get<Detail>(API_ROUTES.ownerBooking(id));
  return res.data.data!.booking;
};

/** Accepts a pending booking. The driver is told. */
export const confirmOwnerBooking = async (id: string): Promise<OwnerBookingDetail> => (await api.patch<Detail>(API_ROUTES.ownerBookingAction(id, "confirm"))).data.data!.booking;

/** Rejects a pending booking. The reason is required; the driver is refunded and told why. */
export const rejectOwnerBooking = async (id: string, reason: string): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingAction(id, "reject"), { reason })).data.data!.booking;

/** Cancels a booking the owner had confirmed. The reason is required; the driver is refunded in full and told why. */
export const cancelOwnerBooking = async (id: string, reason: string): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingAction(id, "cancel"), { reason })).data.data!.booking;

/** The car has arrived and charging begins. */
export const startOwnerBooking = async (id: string, levels?: { socCurrent: number; socTarget: number }): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingAction(id, "start"), levels)).data.data!.booking;

/** Ends the charging. `consumedKwh` is the energy delivered. The driver is asked to pay for it; the session completes when they do. */
export const completeOwnerBooking = async (id: string, consumedKwh: number): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingAction(id, "complete"), { consumedKwh })).data.data!.booking;

/** Approves a late cancellation: the driver is fully refunded. */
export const approveBookingCancellation = async (id: string, note?: string): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingCancellation(id, "approve"), note ? { note } : {})).data.data!.booking;

/** Rejects a late cancellation: the energy is refunded, and the booking fee is kept by the station. */
export const rejectBookingCancellation = async (id: string, note?: string): Promise<OwnerBookingDetail> =>
  (await api.patch<Detail>(API_ROUTES.ownerBookingCancellation(id, "reject"), note ? { note } : {})).data.data!.booking;

/** Records a charger malfunction or another problem. The driver is told. */
export const reportBookingIssue = async (id: string, kind: IssueKind, note: string): Promise<OwnerBookingDetail> =>
  (await api.post<Detail>(API_ROUTES.ownerBookingIssues(id), { kind, note })).data.data!.booking;
