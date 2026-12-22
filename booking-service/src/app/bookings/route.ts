import { createBookingSchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.bookingController.list, { auth: "user" });
export const POST = route((d) => d.bookingController.create, { auth: "user", rateLimit: { name: "booking-create", limit: 30, windowMs: 15 * 60_000 }, schema: createBookingSchema });
