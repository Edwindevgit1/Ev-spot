import { TOP_UPS } from "../../../constants/limits";
import { route } from "../../../utils/routeHandler";
import { startTopUpSchema } from "../../../validations/topUp.validations";

export const dynamic = "force-dynamic";

/** Whether money can be added through Razorpay, and whether that is its test mode. */
export const GET = route((d) => d.topUpController.options, { auth: true });
/** Opens a Razorpay order for the signed-in driver's or owner's wallet. */
export const POST = route((d) => d.topUpController.start, { auth: true, rateLimit: TOP_UPS, schema: startTopUpSchema });
