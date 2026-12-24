import { TOP_UP_REPORTS } from "../../../../../constants/limits";
import { route } from "../../../../../utils/routeHandler";
import { confirmTopUpSchema } from "../../../../../validations/topUp.validations";

export const dynamic = "force-dynamic";

/** What Razorpay's payment window gave the browser: the payment, with its signature. */
export const POST = route((d) => d.topUpController.confirm, { auth: true, rateLimit: TOP_UP_REPORTS, schema: confirmTopUpSchema });
