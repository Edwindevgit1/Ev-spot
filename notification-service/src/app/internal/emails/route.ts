import { route } from "@/utils/routeHandler";
import { sendEmailSchema } from "@/validations/notification.validations";

/** The auth service sends its emails (sign-up and password codes) through here. */
export const POST = route((d) => d.internalController.sendEmail, { internal: true, schema: sendEmailSchema });
