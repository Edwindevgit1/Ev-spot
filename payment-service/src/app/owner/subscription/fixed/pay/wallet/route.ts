import { OWNER_WRITES } from "../../../../../../constants/limits";
import { route } from "../../../../../../utils/routeHandler";
import { payFixedSchema } from "../../../../../../validations/payment.validations";

export const dynamic = "force-dynamic";

/** Pays the chosen plan from the owner's wallet. */
export const POST = route((d) => d.paymentController.payFromWallet, { auth: "owner", rateLimit: OWNER_WRITES, schema: payFixedSchema, plans: true });
