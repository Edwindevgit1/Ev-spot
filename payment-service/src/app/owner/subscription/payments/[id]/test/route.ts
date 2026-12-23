import { OWNER_WRITES } from "../../../../../../constants/limits";
import { route } from "../../../../../../utils/routeHandler";
import { testPaymentSchema } from "../../../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

/** Completes or fails a payment as a gateway would. Only while payments are simulated. */
export const POST = route((d) => d.subscriptionController.testPayment, { auth: "owner", rateLimit: OWNER_WRITES, schema: testPaymentSchema, plans: true });
