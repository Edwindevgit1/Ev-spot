import { route } from "@/utils/routeHandler";

/** The signed-in person's newest notices and how many are unread. */
export const GET = route((d) => d.notificationController.list, { auth: true });
