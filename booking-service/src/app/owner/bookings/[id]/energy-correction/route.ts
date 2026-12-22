import { correctEnergySchema } from "@/modules/payment/stuckPayment.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.stuckPaymentController.correctBooking, {
  auth: "owner",
  rateLimit: { name: "owner-booking-writes", limit: 120, windowMs: 15 * 60_000 },
  schema: correctEnergySchema,
});
