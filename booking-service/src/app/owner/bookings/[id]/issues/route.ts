import { reportIssueSchema } from "@/modules/booking/validations/ownerBooking.validations";
import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.ownerBookingController.reportIssue, { auth: "owner", rateLimit: { name: "owner-booking-writes", limit: 120, windowMs: 15 * 60_000 }, schema: reportIssueSchema });
