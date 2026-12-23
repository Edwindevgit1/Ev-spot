import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** One conversation and a page of its messages: the newest, or those before ?before=. */
export const GET = route((d) => d.chatController.page, { auth: true });
