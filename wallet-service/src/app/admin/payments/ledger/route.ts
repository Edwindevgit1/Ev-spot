import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Every payment on the platform, newest first (read only). Filters by type and direction; pages by cursor or number. */
export const GET = route((d) => d.adminWalletController.ledger, { auth: "admin", wallets: true });
