import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

export const PATCH = route((d) => d.chatController.read, { auth: true });
