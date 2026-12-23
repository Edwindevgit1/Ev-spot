import { COMMISSION_TERMS, FIXED_TERMS } from "../constants/subscription.constants";
import type { IPlanDTO, ISubscriptionDTO } from "../dtos/subscription.dto";
import type { IOwnerSubscription, ISubscriptionPlan } from "../models/subscription.model";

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
