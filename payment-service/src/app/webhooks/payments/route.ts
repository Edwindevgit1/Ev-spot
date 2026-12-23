import { route } from "../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** No session: the gateway calls this. The signature over the raw body is the only credential. */
export const POST = route((d) => d.subscriptionController.webhook, { rateLimit: { name: "payment-webhook", limit: 300, windowMs: 60_000 }, plans: true });
