import type { Response } from "express";

/** A comment line every this often, so proxies do not close a quiet stream. */
const HEARTBEAT_MS = 25_000;
/**
 * A stream ends after this long, and the browser opens a new one (EventSource does that by itself). The session and the
 * block are checked again then, well before the 15-minute access token runs out.
 */
const MAX_LIFETIME_MS = 5 * 60_000;

/** Starts listening for events. Returns the function that stops it; `onEvict` is called when the stream has to end. */
type Subscribe<E> = (listener: (event: E) => void, onEvict: () => void) => () => void;

/** Keeps the response open and writes each event to it (Server-Sent Events). Not Nest's @Sse, which has no comment lines or `retry`. */
export function openLiveStream<E extends { type: string }>(response: Response, subscribe: Subscribe<E>, timing = { heartbeatMs: HEARTBEAT_MS, maxLifetimeMs: MAX_LIFETIME_MS }): void {
  response.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    Connection: "keep-alive",
    // Tells nginx-style proxies not to hold the stream back.
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();

  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    unsubscribe();
    response.end();
  };
  const write = (text: string) => {
    if (open) response.write(text);
  };
  const heartbeat = setInterval(() => write(": ping\n\n"), timing.heartbeatMs);
  const lifetime = setTimeout(close, timing.maxLifetimeMs);
  const unsubscribe = subscribe((event) => write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`), close);
  // The client went away.
  response.on("close", close);
  // How long the browser waits before it opens the stream again, and a first event so it knows it is connected.
  write("retry: 5000\n\nevent: ready\ndata: {}\n\n");
}
