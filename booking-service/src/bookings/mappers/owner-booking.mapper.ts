import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../../clients/station/station";
import { customerOn } from "../../clients/user/customer";
import type { PayableSession } from "../../energy-payments/domain/payable-session";
import { toCorrectionInfo } from "../../energy-payments/owner-payment-view";
import { bookingRules } from "../../energy-payments/session-rules";
import { bookingReference, customerIdOf, isCancellationOpen, paidParts } from "../booking.rules";
import type { IBooking } from "../domain/booking";
import type { OwnerBookingDetailDto, OwnerBookingRowDto } from "../dto/owner-booking.dto";
import { toCancellationDto } from "./booking.mapper";

const iso = (d?: Date) => (d ? d.toISOString() : undefined);

export const toOwnerRowDto = (b: IBooking): OwnerBookingRowDto => ({
  id: b._id.toString(),
  reference: bookingReference(b._id),
  customerName: customerOn(b)?.name ?? "Unknown customer",
  carLabel: b.carLabel,
  stationId: b.stationId.toString(),
  stationName: b.stationName,
  ...(b.chargerId ? { chargerId: b.chargerId } : {}),
  ...(b.chargerType ? { chargerType: b.chargerType } : {}),
  startsAt: b.startsAt.toISOString(),
  endsAt: b.endsAt.toISOString(),
  amountPaise: b.amountPaise,
  paymentStatus: b.paymentStatus,
  status: b.status,
  ...(b.rescheduledFrom ? { rescheduledFrom: b.rescheduledFrom.toISOString() } : {}),
  cancellationRequested: isCancellationOpen(b),
});

export const toOwnerDetailDto = (b: IBooking): OwnerBookingDetailDto => {
  const c = customerOn(b);
  const { feePaise } = paidParts(b);
  const tariff = b.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;
  const estimatedCostPaise = Math.round(b.energyKwh * tariff);
  const refunded = b.refundedPaise ?? 0;
  const cancellation = toCancellationDto(b);
  return {
    id: b._id.toString(),
    reference: bookingReference(b._id),
    status: b.status,
    ...(b.statusNote ? { statusNote: b.statusNote } : {}),
    customer: { id: customerIdOf(b), name: c?.name ?? "Unknown customer", email: c?.email ?? "", ...(c?.phone ? { phone: c.phone } : {}) },
    vehicle: b.car
      ? {
          nickname: b.car.nickname,
          ...(b.car.registrationNumber ? { registrationNumber: b.car.registrationNumber } : {}),
          ...(b.car.batteryKwh !== undefined ? { batteryKwh: b.car.batteryKwh } : {}),
          connectorType: b.car.connectorType,
        }
      : null,
    carLabel: b.carLabel,
    charging: {
      ...(b.socCurrent !== undefined ? { socCurrent: b.socCurrent } : {}),
      ...(b.socTarget !== undefined ? { socTarget: b.socTarget } : {}),
      estimatedEnergyKwh: b.energyKwh,
      tariffPaisePerKwh: tariff,
      estimatedCostPaise,
      ...(b.car?.batteryKwh !== undefined ? { batteryKwh: b.car.batteryKwh } : {}),
    },
    booking: {
      stationId: b.stationId.toString(),
      stationName: b.stationName,
      ...(b.stationCode ? { stationCode: b.stationCode } : {}),
      ...(b.chargerId ? { chargerId: b.chargerId } : {}),
      ...(b.chargerType ? { chargerType: b.chargerType } : {}),
      ...(b.chargerConnector ? { chargerConnector: b.chargerConnector } : {}),
      ...(b.chargerPowerKw !== undefined ? { chargerPowerKw: b.chargerPowerKw } : {}),
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      durationMinutes: Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000),
      energyKwh: b.energyKwh,
      bookedAt: b.createdAt.toISOString(),
    },
    energyCorrection: toCorrectionInfo(bookingRules, b as unknown as PayableSession),
    payment: {
      amountPaise: b.amountPaise,
      bookingFeePaise: feePaise,
      estimatedCostPaise,
      tariffPaisePerKwh: tariff,
      ...(b.consumedKwh !== undefined ? { consumedKwh: b.consumedKwh } : {}),
      ...(b.consumedPaise !== undefined ? { consumedPaise: b.consumedPaise } : {}),
      ...(b.status === "awaiting_payment" && b.energyDuePaise ? { energyDuePaise: b.energyDuePaise } : {}),
      ...(b.energyPaymentTransactionId ? { energyPaymentTransactionId: b.energyPaymentTransactionId } : {}),
      method: b.paymentMethod ?? "wallet",
      ...(b.paymentTransactionId ? { transactionId: b.paymentTransactionId } : {}),
      status: b.paymentStatus,
      refundStatus: refunded <= 0 ? "none" : refunded >= b.amountPaise ? "full" : "partial",
      refundedPaise: refunded,
      ...(b.refundTransactionId ? { refundTransactionId: b.refundTransactionId } : {}),
      ...(b.ownerEarnedPaise !== undefined ? { ownerEarnedPaise: b.ownerEarnedPaise } : {}),
    },
    ...(cancellation ? { cancellation } : {}),
    cancellationOpen: isCancellationOpen(b),
    ...(b.rescheduledFrom ? { rescheduledFrom: b.rescheduledFrom.toISOString() } : {}),
    timeline: {
      ...(b.confirmedAt ? { confirmedAt: iso(b.confirmedAt) } : {}),
      ...(b.startedAt ? { startedAt: iso(b.startedAt) } : {}),
      ...(b.completedAt ? { completedAt: iso(b.completedAt) } : {}),
      ...(b.rejectedAt ? { rejectedAt: iso(b.rejectedAt) } : {}),
      ...(b.cancelledAt ? { cancelledAt: iso(b.cancelledAt) } : {}),
    },
    issues: b.issues.map((i) => ({ kind: i.kind, note: i.note, reportedAt: i.reportedAt.toISOString() })),
  };
};
