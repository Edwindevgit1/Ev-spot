import { declineWalkInSchema } from "@/modules/walkin/validations/walkIn.validations";
import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.ownerWalkInController.cancel, { auth: "owner", rateLimit: { name: "owner-walk-in-writes", limit: 120, windowMs: 15 * 60_000 }, schema: declineWalkInSchema });
