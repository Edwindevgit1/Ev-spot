import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/**
 * The live stream (Server-Sent Events) of the signed-in person's messages. The session is named in ?session=, because the
 * browser's EventSource cannot set headers.
 */
export const GET = route((d) => d.streamController.stream, { auth: true, rateLimit: { name: "stream", limit: 120, windowMs: 60_000 } });
