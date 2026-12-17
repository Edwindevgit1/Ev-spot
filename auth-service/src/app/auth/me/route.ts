import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.authController.getMe, { auth: true });
