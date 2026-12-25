import type { CommissionTransaction } from "./domain/commission-transaction";
import type { SubscriptionPayment } from "./domain/subscription-payment";
import type { CommissionDto } from "./dto/commission.dto";
import type { PaymentDto } from "./dto/payment.dto";

const iso = (d?: Date | null): string | null => (d ? d.toISOString() : null);

export const toPaymentDto = (p: SubscriptionPayment, owner?: { name: string; email: string }): PaymentDto => ({
  id: p._id.toString(),
  ownerId: p.ownerId.toString(),
  subscriptionId: p.subscriptionId.toString(),
  kind: p.kind,
  amountPaise: p.amountPaise,
  status: p.status,
  providerOrderId: p.providerOrderId,
  providerPaymentId: p.providerPaymentId ?? null,
  mode: p.mode ?? null,
  failureReason: p.failureReason ?? null,
  paidAt: iso(p.paidAt),
  periodStart: iso(p.periodStart),
  periodEnd: iso(p.periodEnd),
  createdAt: p.createdAt.toISOString(),
  ...(owner ? { ownerName: owner.name, ownerEmail: owner.email } : {}),
});

export const toCommissionDto = (c: CommissionTransaction, owner?: { name: string; email: string }): CommissionDto => ({
  id: c._id.toString(),
  ownerId: c.ownerId.toString(),
  bookingId: c.bookingId.toString(),
  stationId: c.stationId.toString(),
  grossPaise: c.grossPaise,
  commissionPercent: c.commissionPercent,
  originalCommissionPaise: c.originalCommissionPaise,
  commissionPaise: c.commissionPaise,
  ownerNetPaise: c.ownerNetPaise,
  refundedPaise: c.refundedPaise,
  status: c.status,
  settlement: c.settlement,
  mode: c.mode ?? null,
  createdAt: c.createdAt.toISOString(),
  ...(owner ? { ownerName: owner.name, ownerEmail: owner.email } : {}),
});
