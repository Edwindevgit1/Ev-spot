import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.carController.getOf, { internal: true });
