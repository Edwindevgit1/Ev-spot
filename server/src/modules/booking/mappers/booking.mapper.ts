import type { IBooking } from "../models/booking.model.js";
import type { IBookingDTO, ICancellationDTO } from "../dtos/booking.dto.js";
import { FREE_CANCEL_HOURS } from "../constants/booking.constants.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../../station/models/station.model.js";
import { paidParts } from "../rules/booking.rules.js";
import { toChargingInfo, toPaymentInfo } from "../../payment/sessionStatus.mapper.js";

/** Short booking ID shown to drivers and owners, e.g. BKG-1A2B3C4D. */
export const bookingReference = (id: { toString(): string }): string => `BKG-${id.toString().slice(-8).toUpperCase()}`;

/** The cancellation request, if the driver made one. */
export const toCancellationDTO = (b: IBooking): ICancellationDTO | undefined => {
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

export const toBookingDTO = (b: IBooking): IBookingDTO => {
  const { feePaise } = paidParts(b);
  const tariff = b.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;
  const cancellation = toCancellationDTO(b);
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
    payment: toPaymentInfo("booking", b),
    charging: toChargingInfo("booking", b),
  };
};
