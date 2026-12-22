import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.notificationController.markAllRead, { auth: true });
