import { closeRequestSchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.bookingController.closeRequest, { auth: "user", rateLimit: { name: "booking-close", limit: 30, windowMs: 15 * 60_000 }, schema: closeRequestSchema });
