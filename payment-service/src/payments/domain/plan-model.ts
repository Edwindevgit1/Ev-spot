/** The kinds of plan, as the subscription service names them. */
export const PLAN_MODELS = ["fixed", "commission"] as const;
export type PlanModel = (typeof PLAN_MODELS)[number];
