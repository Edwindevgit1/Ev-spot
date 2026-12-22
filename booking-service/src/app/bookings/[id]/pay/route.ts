import { payEnergySchema } from "@/modules/payment/stuckPayment.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.bookingController.pay, { auth: "user", rateLimit: { name: "booking-pay", limit: 30, windowMs: 15 * 60_000 }, schema: payEnergySchema });
