import type { CommissionTransaction } from "../../../../domain/commission-transaction";
import type { RevenueEntry } from "../../../../domain/revenue-entry";
import type { SubscriptionPayment } from "../../../../domain/subscription-payment";
import type { CommissionTransactionSchemaClass } from "../entities/commission-transaction.schema";
import type { RevenueEntrySchemaClass } from "../entities/revenue-entry.schema";
import type { SubscriptionPaymentSchemaClass } from "../entities/subscription-payment.schema";

/** The stored records as the rest of the service knows them. A field that an older record does not have stays undefined. */
export class PaymentMapper {
  static toPayment(this: void, raw: SubscriptionPaymentSchemaClass): SubscriptionPayment {
    return {
      _id: raw._id,
      ownerId: raw.ownerId,
      subscriptionId: raw.subscriptionId,
      kind: raw.kind,
      amountPaise: raw.amountPaise,
      status: raw.status,
      provider: raw.provider,
      providerOrderId: raw.providerOrderId,
      providerPaymentId: raw.providerPaymentId,
      mode: raw.mode,
      currency: raw.currency,
      period: raw.period,
      capturedAt: raw.capturedAt,
      recoveryTriedAt: raw.recoveryTriedAt,
      returnedAt: raw.returnedAt,
      extraCaptures: raw.extraCaptures?.map(({ providerPaymentId, capturedAt, returnedAt }) => ({ providerPaymentId, capturedAt, returnedAt })),
      failureReason: raw.failureReason,
      paidAt: raw.paidAt,
      periodStart: raw.periodStart,
      periodEnd: raw.periodEnd,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }

  static toRevenueEntry(this: void, raw: RevenueEntrySchemaClass): RevenueEntry {
    return {
      _id: raw._id,
      paymentId: raw.paymentId,
      ownerId: raw.ownerId,
      subscriptionId: raw.subscriptionId,
      kind: raw.kind,
      planType: raw.planType,
      amountPaise: raw.amountPaise,
      mode: raw.mode,
      recoveredAt: raw.recoveredAt,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }

  static toCommission(this: void, raw: CommissionTransactionSchemaClass): CommissionTransaction {
    return {
      _id: raw._id,
      ownerId: raw.ownerId,
      subscriptionId: raw.subscriptionId,
      bookingId: raw.bookingId,
      sessionKind: raw.sessionKind,
      stationId: raw.stationId,
      driverId: raw.driverId,
      grossPaise: raw.grossPaise,
      commissionPercent: raw.commissionPercent,
      originalCommissionPaise: raw.originalCommissionPaise,
      commissionPaise: raw.commissionPaise,
      ownerNetPaise: raw.ownerNetPaise,
      refundedPaise: raw.refundedPaise,
      status: raw.status,
      settlement: raw.settlement,
      ownerWalletTransactionId: raw.ownerWalletTransactionId,
      mode: raw.mode,
      adjustments: (raw.adjustments ?? []).map(({ refundedPaise, commissionReversedPaise, at }) => ({ refundedPaise, commissionReversedPaise, at })),
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }
}
