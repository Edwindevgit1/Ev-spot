import { route } from "@/utils/routeHandler";
import { openConversationSchema } from "@/validations/chat.validations";

export const dynamic = "force-dynamic";

/** The signed-in person's conversations. */
export const GET = route((d) => d.chatController.list, { auth: true });
/** Opens the conversation about one of their bookings or walk-ins. */
export const POST = route((d) => d.chatController.open, { auth: true, rateLimit: { name: "open", limit: 60, windowMs: 60_000 }, schema: openConversationSchema });
