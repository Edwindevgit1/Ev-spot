import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.ownerWalkInController.list, { auth: "owner" });
