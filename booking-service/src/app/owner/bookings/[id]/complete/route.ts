import { completeBookingSchema } from "@/modules/booking/validations/ownerBooking.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.ownerBookingController.complete, { auth: "owner", rateLimit: { name: "owner-booking-writes", limit: 120, windowMs: 15 * 60_000 }, schema: completeBookingSchema });
