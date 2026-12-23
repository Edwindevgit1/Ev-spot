import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { LiveEvent, LiveHub } from "@/services/live/liveHub";

/** A comment line every this often, so proxies do not close a quiet stream. */
const HEARTBEAT_MS = 25_000;
/**
 * A stream ends after this long, and the browser opens a new one (EventSource does that by itself). The session and the
 * block are checked again then, well before the 15-minute access token runs out.
 */
const MAX_LIFETIME_MS = 5 * 60_000;

/** The live stream (Server-Sent Events): the signed-in person gets each new message of their conversations. */
export class StreamController {
  constructor(
    private _hub: LiveHub,
    private _timing = { heartbeatMs: HEARTBEAT_MS, maxLifetimeMs: MAX_LIFETIME_MS },
  ) {}

  stream = async (req: IHttpRequest): Promise<Response> => {
    const userId = req.user!.userId;
    const encoder = new TextEncoder();
    let close = () => {};

    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        let open = true;
        const write = (text: string) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            close();
          }
        };
        const heartbeat = setInterval(() => write(": ping\n\n"), this._timing.heartbeatMs);
        const lifetime = setTimeout(() => close(), this._timing.maxLifetimeMs);
        const unsubscribe = this._hub.subscribe(
          userId,
          (event: LiveEvent) => write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
          () => close(),
        );
        close = () => {
          if (!open) return;
          open = false;
          clearInterval(heartbeat);
          clearTimeout(lifetime);
          unsubscribe();
          try {
            controller.close();
          } catch {
            /* already closed by the client */
          }
        };
        req.signal.addEventListener("abort", () => close());
        // How long the browser waits before it opens the stream again, and a first event so it knows it is connected.
        write("retry: 5000\n\nevent: ready\ndata: {}\n\n");
      },
      cancel: () => close(),
    });

    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store, no-transform",
        connection: "keep-alive",
        // Tells nginx-style proxies not to hold the stream back.
        "x-accel-buffering": "no",
      },
    });
  };
}
