import { OWNER_WRITES } from "../../../../../constants/limits";
import { route } from "../../../../../utils/routeHandler";
import { payFixedSchema } from "../../../../../validations/payment.validations";

export const dynamic = "force-dynamic";

/** Opens a gateway payment for the chosen plan. */
export const POST = route((d) => d.paymentController.payFixed, { auth: "owner", rateLimit: OWNER_WRITES, schema: payFixedSchema, plans: true });
