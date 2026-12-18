import { route } from "@/utils/routeHandler";

/** The user service asks this for profiles (hasPassword) and before making an account an admin. */
export const GET = route((d) => d.internalController.credentials, { internal: true });
