import { slotsQuerySchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.bookingController.slots, { auth: "user", rateLimit: { name: "booking-slots", limit: 120, windowMs: 60_000 }, schema: slotsQuerySchema });
