import { payEnergySchema } from "@/modules/payment/stuckPayment.validations";
import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.walkInController.pay, { auth: "user", rateLimit: { name: "walk-in-writes", limit: 60, windowMs: 15 * 60_000 }, schema: payEnergySchema });
