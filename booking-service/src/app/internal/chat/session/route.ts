import { chatSessionSchema } from "@/modules/chatLink/validations/chatLink.validations";
import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** Whose booking or walk-in this is, for the chat service. */
export const GET = route((d) => d.chatLinkController.session, { internal: true, schema: chatSessionSchema });
