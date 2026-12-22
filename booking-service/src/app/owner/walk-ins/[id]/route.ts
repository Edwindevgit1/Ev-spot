import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.ownerWalkInController.get, { auth: "owner" });
