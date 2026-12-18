import { route } from "@/utils/routeHandler";

/** One account, for the auth service (sign-in, /auth/me). */
export const GET = route((d) => d.internalController.get, { internal: true });
