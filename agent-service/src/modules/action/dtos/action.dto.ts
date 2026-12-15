import type { IBookingAction } from "../models/pendingAction.model.js";
import { FAILURE_TEXT } from "../services/bookingErrors.js";
import type { BookingResult } from "../rules/actionKinds.js";
import type { ActionStatus } from "../rules/actionState.js";

/**
 * A pending action as the web app sees it. Every figure here was read from EV Spot when the proposal was made (the
 * `display` snapshot) or is the driver's own input; none comes from the language model. `paramsHash` is what an approval
 * must send back. `result.bookingStatus` is EV Spot's status for the booking, never inferred here.
 */
export interface ActionDTO {
  id: string;
  /** Booking actions only: a walk-in action has no DTO yet (Phase 6c) and is never sent through this one. */
  kind: "booking";
  status: ActionStatus;
  createdAt: string;
  expiresAt: string;
  paramsHash: string;
  booking: {
    stationId: string;
    stationName?: string;
    carId: string;
    chargerIndex: number;
    chargerId?: string;
    connectorType?: string;
    powerKw?: number;
    startsAt: string;
    endsAt?: string;
    slotDate: string;
    socCurrent: number;
    socTarget: number;
    energyKwh?: number;
    tariffPaisePerKwh?: number;
    estimatedCostPaise?: number;
    bookingFeePaise?: number;
  };
  /** The wallet balance when the proposal was made. Advisory: EV Spot decides when the booking is placed. */
  wallet?: { balancePaise: number; sufficient: boolean; checkedAt?: string };
  notice?: string;
  /** The booking EV Spot made. `message` is built from EV Spot's own status: "confirmed" only when EV Spot says so. */
  result?: {
    bookingId: string;
    reference?: string;
    bookingStatus?: string;
    bookingFeePaise?: number;
    /** Set once the station rejected or cancelled the booking: what it did, and its own words. The message says it in fixed wording. */
    ownerDecision?: "station_rejected" | "station_cancelled";
    ownerReason?: string;
    message: string;
  };
  /** Why it did not, or may not have, gone through. `message` is for the driver. */
  failure?: { stage: "before_create" | "after_unknown"; code: string; message: string };
}

const rupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

/** Fixed wording from EV Spot's own booking status. Never "confirmed" unless EV Spot reports confirmed. */
function resultMessage(r: BookingResult): string {
  const ref = r.reference ? ` (${r.reference})` : "";
  if (r.ownerDecision) {
    const refund = r.refundedPaise ? ` ₹${rupees(r.refundedPaise)} has been refunded to your wallet.` : "";
    const said = r.ownerDecision === "station_rejected" ? `The station rejected your booking request${ref}.` : `The station cancelled your booking${ref}.`;
    return `${said}${refund}`;
  }
  const fee = r.bookingFeePaise !== undefined ? ` ₹${rupees(r.bookingFeePaise)} was taken from your wallet.` : "";
  if (r.bookingStatus === "pending") return `Request sent${ref}. The station has not confirmed yet.${fee}`;
  if (r.bookingStatus === "confirmed") return `The station confirmed your booking${ref}.`;
  return `Booking${ref} is ${r.bookingStatus ?? "recorded"}. See My bookings for details.`;
}

function failureMessage(a: IBookingAction): string {
  const f = a.failure!;
  if (a.status === "outcome_unknown") return "Checking whether your request went through…";
  const text = f.message ?? FAILURE_TEXT[f.code] ?? "The request did not go through.";
  return f.stage === "before_create" ? `${text} Nothing was booked.` : text;
}

export function toActionDTO(a: IBookingAction): ActionDTO {
  const d = a.display ?? {};
  const fee = d.bookingFeePaise;
  return {
    id: String(a._id),
    kind: a.kind,
    status: a.status,
    createdAt: a.createdAt.toISOString(),
    expiresAt: a.expiresAt.toISOString(),
    paramsHash: a.paramsHash,
    booking: {
      stationId: a.params.stationId,
      ...(d.stationName !== undefined ? { stationName: d.stationName } : {}),
      carId: a.params.carId,
      chargerIndex: a.params.chargerIndex,
      ...(d.chargerId !== undefined ? { chargerId: d.chargerId } : {}),
      ...(d.connectorType !== undefined ? { connectorType: d.connectorType } : {}),
      ...(d.powerKw !== undefined ? { powerKw: d.powerKw } : {}),
      startsAt: a.params.startsAt,
      ...(d.endsAt ? { endsAt: d.endsAt.toISOString() } : {}),
      slotDate: a.params.slotDate,
      socCurrent: a.params.socCurrent,
      socTarget: a.params.socTarget,
      ...(d.energyKwh !== undefined ? { energyKwh: d.energyKwh } : {}),
      ...(d.tariffPaisePerKwh !== undefined ? { tariffPaisePerKwh: d.tariffPaisePerKwh } : {}),
      ...(d.estimatedCostPaise !== undefined ? { estimatedCostPaise: d.estimatedCostPaise } : {}),
      ...(fee !== undefined ? { bookingFeePaise: fee } : {}),
    },
    ...(d.walletBalancePaise !== undefined && fee !== undefined
      ? { wallet: { balancePaise: d.walletBalancePaise, sufficient: d.walletBalancePaise >= fee, ...(d.checkedAt ? { checkedAt: d.checkedAt.toISOString() } : {}) } }
      : {}),
    ...(fee !== undefined ? { notice: `Pay now: ₹${rupees(fee)} booking fee. Charging cost is paid after charging. The station must confirm.` } : {}),
    ...(a.result
      ? {
          result: {
            bookingId: a.result.bookingId,
            ...(a.result.reference ? { reference: a.result.reference } : {}),
            ...(a.result.bookingStatus ? { bookingStatus: a.result.bookingStatus } : {}),
            ...(a.result.bookingFeePaise !== undefined ? { bookingFeePaise: a.result.bookingFeePaise } : {}),
            ...(a.result.ownerDecision ? { ownerDecision: a.result.ownerDecision } : {}),
            ...(a.result.ownerReason ? { ownerReason: a.result.ownerReason } : {}),
            message: resultMessage(a.result),
          },
        }
      : {}),
    ...(a.failure ? { failure: { stage: a.failure.stage, code: a.failure.code, message: failureMessage(a) } } : {}),
  };
}
