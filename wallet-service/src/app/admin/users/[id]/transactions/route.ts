import { route } from "../../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

export const GET = route((d) => d.adminWalletController.transactions, { auth: "admin", wallets: true });
