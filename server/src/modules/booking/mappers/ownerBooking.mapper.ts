import type { Types } from "mongoose";
import type { IBooking } from "../models/booking.model.js";
import { bookingAdapter } from "../../payment/energyPayment.adapters.js";
import type { PayableSession } from "../../payment/energyPayment.service.js";
import { toCorrectionInfo } from "../../payment/ownerPaymentView.js";
import type { IOwnerBookingDetailDTO, IOwnerBookingRowDTO } from "../dtos/ownerBooking.dto.js";
import { bookingReference, toCancellationDTO } from "./booking.mapper.js";
import { isCancellationOpen, paidParts } from "../rules/booking.rules.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../../station/models/station.model.js";

/** The customer filled in by populate("userId"). Null when the account no longer exists. */
interface Customer {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
}
const customerOf = (b: IBooking): Customer | null => {
  const u = b.userId as unknown as Partial<Customer> | null;
  return u && typeof u === "object" && "name" in u ? (u as Customer) : null;
};

/** The customer's account id, whether or not the customer was populated. */
export const customerIdOf = (b: IBooking): string => String((b.userId as unknown as { _id?: unknown })?._id ?? b.userId);

const iso = (d?: Date) => (d ? d.toISOString() : undefined);

export const toOwnerRowDTO = (b: IBooking): IOwnerBookingRowDTO => ({
  id: b._id.toString(),
  reference: bookingReference(b._id),
  customerName: customerOf(b)?.name ?? "Unknown customer",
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
  cancellationRequested: isCancellationOpen(b),
});

export const toOwnerDetailDTO = (b: IBooking): IOwnerBookingDetailDTO => {
  const c = customerOf(b);
  const { feePaise } = paidParts(b);
  const tariff = b.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;
  const estimatedCostPaise = Math.round(b.energyKwh * tariff);
  const refunded = b.refundedPaise ?? 0;
  const cancellation = toCancellationDTO(b);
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
    energyCorrection: toCorrectionInfo(bookingAdapter, b as unknown as PayableSession),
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
