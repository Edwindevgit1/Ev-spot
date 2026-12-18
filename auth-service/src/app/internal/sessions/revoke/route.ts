import { route } from "@/utils/routeHandler";
import { revokeSessionsSchema } from "@/validations/internal.validations";

/** The user service calls this when an admin blocks an account or removes admin rights. */
export const POST = route((d) => d.internalController.revokeSessions, { internal: true, schema: revokeSessionsSchema });
