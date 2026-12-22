import { takenQuerySchema } from "@/modules/booking/validations/booking.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.bookingController.taken, { auth: "user", schema: takenQuerySchema });
