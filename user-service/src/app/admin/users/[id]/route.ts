import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.adminAccountController.getUser, { auth: "admin" });
