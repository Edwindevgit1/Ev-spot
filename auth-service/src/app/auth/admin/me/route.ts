import { route } from "@/utils/routeHandler";

/** Server-side proof that the session is an admin. Re-reads the account, so a demoted admin loses access at once. */
export const GET = route((d) => d.authController.getAdminMe, { auth: "admin" });
