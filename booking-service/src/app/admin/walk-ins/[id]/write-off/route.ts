import { writeOffSchema } from "@/modules/payment/stuckPayment.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.stuckPaymentController.writeOffWalkIn, { auth: "admin", rateLimit: { name: "write-off-walk-in", limit: 60, windowMs: 15 * 60_000 }, schema: writeOffSchema });
