import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One wallet operation, for the booking service and the server: see walletOperations. */
export const POST = route((d) => d.internalWalletController.run, { internal: true, wallets: true });
