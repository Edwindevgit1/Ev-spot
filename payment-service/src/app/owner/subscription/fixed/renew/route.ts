import { OWNER_WRITES } from "../../../../../constants/limits";
import { route } from "../../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Opens a gateway payment for the next month. */
export const POST = route((d) => d.subscriptionController.renew, { auth: "owner", rateLimit: OWNER_WRITES, plans: true });
