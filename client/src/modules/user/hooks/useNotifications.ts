import { useCallback, useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { announceLiveNotification, type LiveNotification } from "../../../utils/liveEvents";
import { getSessionKey } from "../../../utils/sessionRole";
import { markAllReadLocal, markReadLocal, resetNotifications, setNotifications } from "../redux/notificationsSlice";
import { getNotifications, markAllNotificationsRead, markNotificationRead } from "../services/user.service";

/** While the live stream is down, the list is still asked for this often. */
const POLL_MS = 60_000;
/** After the stream is refused (an expired access cookie, the service down), wait this long, doubling, before trying again. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;

/** The live stream's address. EventSource cannot set headers, so the session is named in the query. */
export function notificationStreamUrl(): string {
  const session = getSessionKey();
  return `${import.meta.env.VITE_BASE_URL || "/api"}/user/notifications/stream${session ? `?session=${encodeURIComponent(session)}` : ""}`;
}

/**
 * Mount once. Keeps the store fresh while a non-admin user is signed in, and clears it on logout. A live stream (Server-Sent
 * Events) from the notification service says when a notice arrives: the list is reloaded then, and the rest of the app is
 * told (see onLiveNotification), so an owner sees a new booking at once. While the stream is down, the list is polled.
 */
export function useNotificationsSync() {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((s) => (s.auth.user && s.auth.user.role !== "admin" ? s.auth.user.id : null));

  useEffect(() => {
    if (!userId) {
      dispatch(resetNotifications());
      return;
    }
    let cancelled = false;
    let source: EventSource | null = null;
    let live = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const load = () =>
      getNotifications()
        .then((d) => !cancelled && dispatch(setNotifications(d)))
        .catch(() => {}); // a missed load is not worth a toast

    const connect = () => {
      if (cancelled || typeof EventSource === "undefined") return;
      const stream = new EventSource(notificationStreamUrl(), { withCredentials: true });
      source = stream;
      // Sent first on every (re)connection: anything missed while it was down is loaded now.
      stream.addEventListener("ready", () => {
        live = true;
        failures = 0;
        void load();
      });
      stream.addEventListener("notification", (e) => {
        void load();
        try {
          announceLiveNotification(JSON.parse((e as MessageEvent<string>).data) as LiveNotification);
        } catch {
          /* a malformed event still reloaded the list */
        }
      });
      stream.onerror = () => {
        live = false;
        // A dropped connection is retried by the browser. A refused one (closed) is ours to retry: loading through the API
        // first refreshes an expired access cookie.
        if (stream.readyState !== EventSource.CLOSED || cancelled) return;
        stream.close();
        failures++;
        void load().finally(() => {
          if (!cancelled) retry = setTimeout(connect, Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MAX_MS));
        });
      };
    };

    void load();
    connect();
    const timer = setInterval(() => !live && document.visibilityState === "visible" && void load(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(retry);
      source?.close();
    };
  }, [userId, dispatch]);
}

/** Read the list and act on it. Changes show at once and are sent to the server in the background. */
export function useNotifications() {
  const dispatch = useAppDispatch();
  const { items, unreadCount, loaded } = useAppSelector((s) => s.notifications);

  const markRead = useCallback(
    (id: string) => {
      dispatch(markReadLocal(id));
      markNotificationRead(id).catch(() => {});
    },
    [dispatch],
  );
  const markAllRead = useCallback(() => {
    dispatch(markAllReadLocal());
    markAllNotificationsRead().catch(() => {});
  }, [dispatch]);

  return { items, unreadCount, loaded, markRead, markAllRead };
}
