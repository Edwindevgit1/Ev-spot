import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.notificationController.markRead, { auth: true });
