import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.authController.refreshToken);
