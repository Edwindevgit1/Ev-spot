import { route } from "../../../../../../utils/routeHandler";
import { setEnabledSchema } from "../../../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

export const PATCH = route((d) => d.subscriptionController.setEnabled, {
  auth: "admin",
  rateLimit: { name: "admin-plan-enabled", limit: 60, windowMs: 15 * 60_000 },
  schema: setEnabledSchema,
  plans: true,
});
