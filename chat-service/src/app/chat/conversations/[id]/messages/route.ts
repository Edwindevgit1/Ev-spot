import { route } from "@/utils/routeHandler";
import { sendMessageSchema } from "@/validations/chat.validations";

export const dynamic = "force-dynamic";

export const POST = route((d) => d.chatController.send, { auth: true, rateLimit: { name: "send", limit: 60, windowMs: 60_000 }, schema: sendMessageSchema });
