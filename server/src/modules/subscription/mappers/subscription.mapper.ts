import { COMMISSION_TERMS, FIXED_TERMS } from "../constants/subscription.constants.js";
import type { ICommissionDTO, IPaymentDTO, IPlanDTO, ISubscriptionDTO } from "../dtos/subscription.dto.js";
import type { ICommissionTransaction, IOwnerSubscription, ISubscriptionPayment, ISubscriptionPlan } from "../models/subscription.model.js";

const iso = (d?: Date | null): string | null => (d ? d.toISOString() : null);

export const toPlanDTO = (p: ISubscriptionPlan): IPlanDTO => ({
  model: p.planType,
  enabled: p.enabled,
  monthlyAmountPaise: p.monthlyAmountPaise ?? null,
  commissionPercent: p.commissionPercent ?? null,
  version: p.version,
  terms: p.planType === "fixed" ? FIXED_TERMS : COMMISSION_TERMS,
  updatedAt: p.updatedAt.toISOString(),
});

export const toSubscriptionDTO = (s: IOwnerSubscription): ISubscriptionDTO => ({
  id: s._id.toString(),
  ownerId: s.ownerId.toString(),
  model: s.planType,
  status: s.status,
  pricing: { planVersion: s.pricing.planVersion, monthlyAmountPaise: s.pricing.monthlyAmountPaise ?? null, commissionPercent: s.pricing.commissionPercent ?? null },
  paymentStatus: s.paymentStatus,
  renewalStatus: s.renewalStatus,
  startDate: iso(s.startDate),
  expiryDate: iso(s.expiryDate),
  agreementAcceptedAt: iso(s.agreementAcceptedAt),
  cancelledAt: iso(s.cancelledAt),
  endedAt: iso(s.endedAt),
  endedReason: s.endedReason ?? null,
  createdAt: s.createdAt.toISOString(),
});

export const toPaymentDTO = (p: ISubscriptionPayment, owner?: { name: string; email: string }): IPaymentDTO => ({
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

export const toCommissionDTO = (c: ICommissionTransaction, owner?: { name: string; email: string }): ICommissionDTO => ({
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
