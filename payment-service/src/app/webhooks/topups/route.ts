import { route } from "../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** No session: Razorpay calls this, and signs the raw body. It refuses addresses with its own name in them, hence this one. */
export const POST = route((d) => d.topUpController.webhook, { rateLimit: { name: "topup-webhook", limit: 300, windowMs: 60_000 } });
