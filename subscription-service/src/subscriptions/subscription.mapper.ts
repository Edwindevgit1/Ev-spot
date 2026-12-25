import { HttpStatus } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES, SUBSCRIPTION_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { UpdatePlanDto } from "./dto/update-plan.dto";
import type { PlanPricingInput } from "./subscription.service";
import { COMMISSION_TERMS, FIXED_TERMS } from "../constants/plans";
import type { PlanDto, SubscriptionDto } from "./dto/subscription.dto";
import type { IOwnerSubscription, ISubscriptionPlan } from "./domain/subscription";

const iso = (d?: Date | null): string | null => (d ? d.toISOString() : null);

export const toPlanDto = (p: ISubscriptionPlan): PlanDto => ({
  model: p.planType,
  enabled: p.enabled,
  monthlyAmountPaise: p.monthlyAmountPaise ?? null,
  commissionPercent: p.commissionPercent ?? null,
  version: p.version,
  terms: p.planType === "fixed" ? FIXED_TERMS : COMMISSION_TERMS,
  updatedAt: p.updatedAt.toISOString(),
});

export const toSubscriptionDto = (s: IOwnerSubscription): SubscriptionDto => ({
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

/** What the admin sent, in paise. Refused when it changes nothing. */
export function toPlanChanges({ monthlyAmountRupees, commissionPercent, enabled }: UpdatePlanDto): PlanPricingInput {
  if (monthlyAmountRupees === undefined && commissionPercent === undefined && enabled === undefined) {
    throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION, { form: SUBSCRIPTION_MESSAGES.NOTHING_TO_UPDATE });
  }
  return { commissionPercent, enabled, monthlyAmountPaise: monthlyAmountRupees === undefined ? undefined : Math.round(monthlyAmountRupees * 100) };
}
