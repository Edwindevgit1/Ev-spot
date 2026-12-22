import { quoteQuerySchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.bookingController.quote, { auth: "user", schema: quoteQuerySchema });
