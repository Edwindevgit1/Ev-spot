import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../../clients/station/station";
import { toChargingInfo, toPaymentInfo } from "../../energy-payments/session-status.mapper";
import { FREE_CANCEL_HOURS, RESCHEDULE_HOURS } from "../booking.constants";
import { answerDeadline, bookingReference, paidParts } from "../booking.rules";
import type { IBooking } from "../domain/booking";
import type { BookingDto, CancellationDto } from "../dto/booking.dto";

/** The cancellation request, if the driver made one. */
export const toCancellationDto = (b: IBooking): CancellationDto | undefined => {
  const c = b.cancellationRequest;
  if (!c?.requestedAt) return undefined;
  return {
    reason: c.reason ?? "",
    requestedAt: c.requestedAt.toISOString(),
    ...(c.decision ? { decision: c.decision } : {}),
    ...(c.decidedAt ? { decidedAt: c.decidedAt.toISOString() } : {}),
    ...(c.decisionNote ? { decisionNote: c.decisionNote } : {}),
    ...(c.auto ? { auto: true } : {}),
  };
};

export const toBookingDto = (b: IBooking): BookingDto => {
  const { feePaise } = paidParts(b);
  const tariff = b.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;
  const cancellation = toCancellationDto(b);
  return {
    id: b._id.toString(),
    reference: bookingReference(b._id),
    ...(b.clientRequestId ? { clientRequestId: b.clientRequestId } : {}),
    stationId: b.stationId.toString(),
    stationName: b.stationName,
    ...(b.stationCode ? { stationCode: b.stationCode } : {}),
    carLabel: b.carLabel,
    ...(b.chargerId ? { chargerId: b.chargerId } : {}),
    ...(b.chargerType ? { chargerType: b.chargerType } : {}),
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    bookedAt: b.createdAt.toISOString(),
    ...(b.socCurrent !== undefined ? { socCurrent: b.socCurrent } : {}),
    ...(b.socTarget !== undefined ? { socTarget: b.socTarget } : {}),
    energyKwh: b.energyKwh,
    tariffPaisePerKwh: tariff,
    bookingFeePaise: feePaise,
    estimatedCostPaise: Math.round(b.energyKwh * tariff),
    amountPaise: b.amountPaise,
    ...(b.consumedKwh !== undefined ? { consumedKwh: b.consumedKwh } : {}),
    ...(b.consumedPaise !== undefined ? { consumedPaise: b.consumedPaise } : {}),
    ...(b.status === "awaiting_payment" && b.energyDuePaise ? { energyDuePaise: b.energyDuePaise } : {}),
    refundedPaise: b.refundedPaise ?? 0,
    paymentStatus: b.paymentStatus,
    status: b.status,
    ...(b.statusNote ? { statusNote: b.statusNote } : {}),
    freeCancelUntil: new Date(b.startsAt.getTime() - FREE_CANCEL_HOURS * 60 * 60 * 1000).toISOString(),
    ...(cancellation ? { cancellation } : {}),
    ...(b.status === "pending" ? { cancellableUntil: answerDeadline(b).toISOString() } : {}),
    ...(b.chargerIndex !== undefined ? { chargerIndex: b.chargerIndex } : {}),
    rescheduleUntil: new Date(b.startsAt.getTime() - RESCHEDULE_HOURS * 60 * 60 * 1000).toISOString(),
    ...(b.rescheduledFrom ? { rescheduledFrom: b.rescheduledFrom.toISOString() } : {}),
    payment: toPaymentInfo("booking", b),
    charging: toChargingInfo("booking", b),
  };
};
