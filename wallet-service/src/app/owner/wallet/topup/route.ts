import { topUpSchema } from "../../../../validations/wallet.validations";
import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Test top-up, only while payments are simulated. */
export const POST = route((d) => d.walletController.topUp, { auth: "owner", rateLimit: { name: "topup", limit: 20, windowMs: 15 * 60_000 }, schema: topUpSchema, wallets: true });
