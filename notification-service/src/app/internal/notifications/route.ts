import { route } from "@/utils/routeHandler";
import { createNotificationSchema } from "@/validations/notification.validations";

/** Each service's notification outbox delivers here. Stored once per key, however often it is sent. */
export const POST = route((d) => d.internalController.store, { internal: true, schema: createNotificationSchema });
