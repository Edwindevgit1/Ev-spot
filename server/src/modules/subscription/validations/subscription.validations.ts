import { z } from "zod";
import { SUBSCRIPTION_MESSAGES as M } from "../../../shared/constants/messages.js";
import { MAX_MONTHLY_RUPEES } from "../constants/subscription.constants.js";
import { PLAN_MODELS, SUBSCRIPTION_STATUSES } from "../models/subscription.model.js";

const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const modelParam = z.object({ model: z.enum(PLAN_MODELS, { error: M.PLAN_UNAVAILABLE }) });
const id = z.string().regex(/^[a-f\d]{24}$/i, M.NOT_FOUND);

const rupees = z
  .number({ error: M.AMOUNT_INVALID })
  .gt(0, M.AMOUNT_INVALID)
  .max(MAX_MONTHLY_RUPEES, M.AMOUNT_INVALID)
  .refine(twoDecimals, M.AMOUNT_INVALID);
const percent = z
  .number({ error: M.PERCENT_INVALID })
  .gt(0, M.PERCENT_INVALID)
  .max(100, M.PERCENT_INVALID)
  .refine(twoDecimals, M.PERCENT_INVALID);

/** The admin sends rupees; the server works in paise. Unknown fields are refused. */
export const updatePlanSchema = z.object({
  params: modelParam,
  body: z
    .object({ monthlyAmountRupees: rupees.optional(), commissionPercent: percent.optional(), enabled: z.boolean({ error: "Enabled must be true or false." }).optional() })
    .strict()
    .refine((b) => b.monthlyAmountRupees !== undefined || b.commissionPercent !== undefined || b.enabled !== undefined, { message: M.NOTHING_TO_UPDATE, path: ["form"] })
    .transform(({ monthlyAmountRupees, ...rest }) => ({ ...rest, ...(monthlyAmountRupees !== undefined ? { monthlyAmountPaise: Math.round(monthlyAmountRupees * 100) } : {}) })),
});

export const setEnabledSchema = z.object({ params: modelParam, body: z.object({ enabled: z.boolean({ error: "Enabled must be true or false." }) }).strict() });

export const adminOwnersQuerySchema = z.object({ query: z.object({ status: z.enum([...SUBSCRIPTION_STATUSES, "none"]).optional() }) });

export const selectPlanSchema = z.object({ body: z.object({ model: z.enum(PLAN_MODELS, { error: M.PLAN_UNAVAILABLE }) }).strict() });
export const acceptCommissionSchema = z.object({ body: z.object({ subscriptionId: id, accept: z.boolean({ error: M.AGREEMENT_REQUIRED }) }).strict() });
export const payFixedSchema = z.object({ body: z.object({ subscriptionId: id }).strict() });
export const verifyPaymentSchema = z.object({
  params: z.object({ id }),
  body: z.object({ providerPaymentId: z.string().min(1).max(100), signature: z.string().min(1).max(200) }).strict(),
});
export const testPaymentSchema = z.object({ params: z.object({ id }), body: z.object({ outcome: z.enum(["success", "failure"]) }).strict() });
