import { route } from "@/utils/routeHandler";

/** Every account, newest first. */
export const GET = route((d) => d.adminAccountController.listUsers, { auth: "admin" });
