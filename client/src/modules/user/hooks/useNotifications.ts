import { useCallback, useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { markAllReadLocal, markReadLocal, resetNotifications, setNotifications } from "../redux/notificationsSlice";
import { getNotifications, markAllNotificationsRead, markNotificationRead } from "../services/user.service";

const POLL_MS = 60_000;

/** Mount once. Keeps the store fresh while a non-admin user is signed in, and clears it on logout. */
export function useNotificationsSync() {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((s) => (s.auth.user && s.auth.user.role !== "admin" ? s.auth.user.id : null));

  useEffect(() => {
    if (!userId) {
      dispatch(resetNotifications());
      return;
    }
    let cancelled = false;
    const load = () =>
      getNotifications()
        .then((d) => !cancelled && dispatch(setNotifications(d)))
        .catch(() => {}); // a missed poll is not worth a toast
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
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
