import { OWNER_WRITES } from "../../../../../constants/limits";
import { route } from "../../../../../utils/routeHandler";
import { acceptCommissionSchema } from "../../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

/** Accepting the terms is what activates a commission plan. */
export const POST = route((d) => d.subscriptionController.acceptCommission, { auth: "owner", rateLimit: OWNER_WRITES, schema: acceptCommissionSchema, plans: true });
