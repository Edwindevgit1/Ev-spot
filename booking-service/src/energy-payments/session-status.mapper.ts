import type { IEnergyPayment } from "./domain/energy-payment";
import type { SessionKind } from "./domain/payable-session";
import type { ChargingInfoDto, PaymentInfoDto, PaymentInfoStatus } from "./dto/session-status.dto";
import { revisionOf } from "./payment-revision";

/*
 * Maps a booking or a walk-in to the driver's payment and charging status (Phase 7b). Pure: it reads the session and its payment
 * record, and returns only values meant for the driver. Wallet markers, claims, keys, transaction ids, the audit and the payout are
 * never read into the result. A status this code does not know maps to the safe answer (nothing owed; charging "unknown"), never an error.
 */

/** The fields of a booking or a walk-in these functions read. */
export interface StatusSource {
  status: string;
  payment?: IEnergyPayment;
  startedAt?: Date;
  finishedAt?: Date;
  socCurrent?: number;
  socTarget?: number;
  energyKwh?: number;
  consumedKwh?: number;
  consumedPaise?: number;
  energyDuePaise?: number;
  energyPaymentTransactionId?: string;
  paymentTransactionId?: string;
}

/** What the driver owes for the energy, by where each kind keeps it. */
const dueOf = (kind: SessionKind, s: StatusSource): number => Math.max(0, (kind === "booking" ? s.energyDuePaise : s.consumedPaise) ?? 0);

export function toPaymentInfo(kind: SessionKind, s: StatusSource): PaymentInfoDto {
  const revision = revisionOf(s.payment);
  const base = { revision, amountBasis: "owner_entered" as const };
  const none = (status: PaymentInfoStatus): PaymentInfoDto => ({ status, amountDuePaise: 0, amountPaidPaise: 0, ...base });

  switch (s.status) {
    case "awaiting_payment": {
      const due = dueOf(kind, s);
      if (due <= 0) return none("not_due");
      return { status: s.payment?.state === "processing" ? "processing" : "unpaid", amountDuePaise: due, amountPaidPaise: 0, ...base };
    }
    case "completed": {
      // Paid when an energy payment was made: the payment record says so, or (a session from before payment records) a payment transaction does.
      const paid = s.payment?.state === "paid" || !!(kind === "booking" ? s.energyPaymentTransactionId : s.paymentTransactionId);
      if (!paid) return none("not_due");
      return { status: "paid", amountDuePaise: 0, amountPaidPaise: s.payment?.amountPaise ?? dueOf(kind, s), ...base };
    }
    case "written_off": {
      const entry = [...(s.payment?.audit ?? [])].reverse().find((a) => a.action === "written_off");
      return { status: "written_off", amountDuePaise: 0, amountPaidPaise: 0, amountWrittenOffPaise: entry?.paiseBefore ?? dueOf(kind, s), ...base };
    }
    default:
      return none("not_due");
  }
}

const iso = (d?: Date): string | undefined => (d ? d.toISOString() : undefined);

export function toChargingInfo(kind: SessionKind, s: StatusSource): ChargingInfoDto {
  const state = ((): ChargingInfoDto["state"] => {
    switch (s.status) {
      case "pending":
      case "confirmed":
      case "requested":
      case "accepted":
        return "not_started";
      case "ongoing":
      case "charging":
        return "charging";
      case "awaiting_payment":
      case "written_off":
        return "finished";
      case "completed":
        // A session completes after charging; one that somehow has no energy recorded and was never started did not charge.
        return s.consumedKwh !== undefined || s.startedAt ? "finished" : "not_applicable";
      case "cancelled":
      case "rejected":
        return "not_applicable";
      default:
        return "unknown";
    }
  })();

  const started = state === "charging" || state === "finished";
  const startedAt = started ? iso(s.startedAt) : undefined;
  const finishedAt = state === "finished" ? iso(s.finishedAt) : undefined;
  // The estimate exists only once charging has started. Before that a booking still carries the driver's request, but it is not a charging estimate yet.
  const estimate =
    started && s.energyKwh !== undefined
      ? {
          ...(s.socCurrent !== undefined ? { startSocPercent: s.socCurrent } : {}),
          ...(s.socTarget !== undefined ? { targetSocPercent: s.socTarget } : {}),
          energyKwh: s.energyKwh,
          source: kind === "walk_in" ? ("station_reported_estimate" as const) : ("booking_request_estimate" as const),
        }
      : undefined;
  const delivered = state === "finished" && s.consumedKwh !== undefined ? { energyKwh: s.consumedKwh, source: "owner_entered" as const } : undefined;

  return { state, ...(startedAt ? { startedAt } : {}), ...(finishedAt ? { finishedAt } : {}), ...(estimate ? { estimate } : {}), ...(delivered ? { delivered } : {}) };
}
