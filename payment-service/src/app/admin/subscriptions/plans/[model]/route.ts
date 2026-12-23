import { route } from "../../../../../utils/routeHandler";
import { updatePlanSchema } from "../../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

export const PUT = route((d) => d.subscriptionController.updatePlan, {
  auth: "admin",
  rateLimit: { name: "admin-plan-price", limit: 60, windowMs: 15 * 60_000 },
  schema: updatePlanSchema,
  plans: true,
});
