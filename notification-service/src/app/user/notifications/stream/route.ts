import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/**
 * The live stream (Server-Sent Events) for the signed-in person: an event each time a notice is stored for them. The web
 * app then reloads what it shows. The session is named in ?session=, because the browser's EventSource cannot set headers.
 */
export const GET = route((d) => d.streamController.stream, { auth: true, rateLimit: { name: "stream", limit: 120, windowMs: 60_000 } });
