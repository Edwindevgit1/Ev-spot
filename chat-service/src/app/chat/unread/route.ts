import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** How many messages the signed-in person has not read, for the badge. */
export const GET = route((d) => d.chatController.unread, { auth: true });
