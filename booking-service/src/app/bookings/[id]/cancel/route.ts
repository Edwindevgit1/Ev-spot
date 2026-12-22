import { cancelBookingSchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.bookingController.cancel, { auth: "user", rateLimit: { name: "booking-cancel", limit: 30, windowMs: 15 * 60_000 }, schema: cancelBookingSchema });
