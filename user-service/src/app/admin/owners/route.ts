import { route } from "@/utils/routeHandler";

/** Station owners, those waiting for approval first. */
export const GET = route((d) => d.adminAccountController.listOwners, { auth: "admin" });
