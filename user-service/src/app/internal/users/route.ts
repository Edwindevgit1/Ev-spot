import { route } from "@/utils/routeHandler";
import { createAccountSchema } from "@/validations/user.validations";

/** The auth service creates an account here when its emailed code is entered. Returns the existing one for an email that has one. */
export const POST = route((d) => d.internalController.create, { internal: true, schema: createAccountSchema });
