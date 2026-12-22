import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.ownerBookingController.confirm, { auth: "owner", rateLimit: { name: "owner-booking-writes", limit: 120, windowMs: 15 * 60_000 } });
