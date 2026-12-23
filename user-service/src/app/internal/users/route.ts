import { route } from "@/utils/routeHandler";
import { createAccountSchema } from "@/validations/user.validations";

/** Several accounts by id, for the other services' admin lists, or every owner, for the payment service's. */
export const GET = route((d) => d.internalController.getMany, { internal: true });

/** The auth service creates an account here when its emailed code is entered. Returns the existing one for an email that has one. */
export const POST = route((d) => d.internalController.create, { internal: true, schema: createAccountSchema });
