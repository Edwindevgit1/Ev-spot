import { useEffect, useState } from "react";
import { onLiveNotification } from "../../../utils/liveEvents";
import { CHAT_READ_EVENT } from "../utils/chatEvents";
import { getUnreadMessageCount } from "../services/chat.service";

const POLL_MS = 60_000;

/**
 * How many messages are waiting to be read. Counted again when a notice arrives (the first unread message of a conversation
 * makes one), when messages are read, and once a minute while the page is visible. A failed load counts as none.
 */
export function useUnreadMessageCount(enabled: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      getUnreadMessageCount()
        .then((n) => !cancelled && setCount(n))
        .catch(() => !cancelled && setCount(0));
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    const stop = onLiveNotification(() => void load());
    const onRead = () => void load();
    window.addEventListener(CHAT_READ_EVENT, onRead);
    return () => {
      cancelled = true;
      clearInterval(timer);
      stop();
      window.removeEventListener(CHAT_READ_EVENT, onRead);
    };
  }, [enabled]);

  return enabled ? count : 0;
}
