import { OWNER_WRITES } from "../../../../../../constants/limits";
import { route } from "../../../../../../utils/routeHandler";
import { verifyPaymentSchema } from "../../../../../../validations/payment.validations";

export const dynamic = "force-dynamic";

/** The checkout result, with its signature. */
export const POST = route((d) => d.paymentController.verifyPayment, { auth: "owner", rateLimit: OWNER_WRITES, schema: verifyPaymentSchema, plans: true });
