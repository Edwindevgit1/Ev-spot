import { OWNER_WRITES } from "../../../../constants/limits";
import { route } from "../../../../utils/routeHandler";
import { selectPlanSchema } from "../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

export const POST = route((d) => d.subscriptionController.select, { auth: "owner", rateLimit: OWNER_WRITES, schema: selectPlanSchema, plans: true });
