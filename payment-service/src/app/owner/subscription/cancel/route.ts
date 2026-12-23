import { OWNER_WRITES } from "../../../../constants/limits";
import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Ends the plan at once. */
export const POST = route((d) => d.subscriptionController.cancel, { auth: "owner", rateLimit: OWNER_WRITES, plans: true });
