import { OWNER_WRITES } from "../../../../../../constants/limits";
import { route } from "../../../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Pays the next month from the owner's wallet. */
export const POST = route((d) => d.subscriptionController.renewFromWallet, { auth: "owner", rateLimit: OWNER_WRITES, plans: true });
