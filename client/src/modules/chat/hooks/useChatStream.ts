import { useEffect, useRef } from "react";
import { API_ROUTES } from "../../../constants/apiRoutes";
import { getSessionKey } from "../../../utils/sessionRole";
import type { ChatMessage } from "../chat.types";
import { getUnreadMessageCount } from "../services/chat.service";

/** After the stream is refused (an expired access cookie, the service down), wait this long, doubling, before trying again. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;

/** The live stream's address. EventSource cannot set headers, so the session is named in the query. */
export function chatStreamUrl(): string {
  const session = getSessionKey();
  return `${import.meta.env.VITE_BASE_URL || "/api"}${API_ROUTES.CHAT.STREAM}${session ? `?session=${encodeURIComponent(session)}` : ""}`;
}

export interface ChatStreamHandlers {
  /** On every (re)connection: whatever arrived while it was down should be loaded now. */
  onReady: () => void;
  onMessage: (message: ChatMessage) => void;
}

/** Listens for new messages while the messages page is open. */
export function useChatStream(handlers: ChatStreamHandlers): void {
  const current = useRef(handlers);
  useEffect(() => {
    current.current = handlers;
  });

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let cancelled = false;
    let source: EventSource | null = null;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (cancelled) return;
      const stream = new EventSource(chatStreamUrl(), { withCredentials: true });
      source = stream;
      stream.addEventListener("ready", () => {
        failures = 0;
        current.current.onReady();
      });
      stream.addEventListener("message", (e) => {
        try {
          current.current.onMessage((JSON.parse((e as MessageEvent<string>).data) as { message: ChatMessage }).message);
        } catch {
          current.current.onReady(); // a malformed event: load instead
        }
      });
      stream.onerror = () => {
        // A dropped connection is retried by the browser. A refused one (closed) is ours to retry: a call through the API
        // first refreshes an expired access cookie.
        if (stream.readyState !== EventSource.CLOSED || cancelled) return;
        stream.close();
        failures++;
        void getUnreadMessageCount()
          .catch(() => 0)
          .then(() => {
            if (!cancelled) retry = setTimeout(connect, Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MAX_MS));
          });
      };
    };

    connect();
    return () => {
      cancelled = true;
      clearTimeout(retry);
      source?.close();
    };
  }, []);
}
