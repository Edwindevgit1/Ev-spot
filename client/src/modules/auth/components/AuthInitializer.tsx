import { useEffect, type ReactNode } from "react";
import { useStore } from "react-redux";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { clearCredentials, setCredentials, setInitialized } from "../../../redux/authSlice";
import type { RootState } from "../../../redux/store";
import { savedAccount } from "../../../utils/sessionRole";

/** How often a signed-in tab asks the server whether its account is still allowed in (e.g. not blocked). */
const SESSION_CHECK_MS = 30_000;
/** How long to wait before asking again while the server cannot answer. */
const RETRY_MS = 3_000;
import { getMe } from "../services/auth.service";
import { isServerUnavailable } from "../../../utils/apiError";

/**
 * On every full page load the Redux store starts empty, but the httpOnly cookies may still hold a
 * session. Ask the server who we are (the interceptor refreshes an expired access cookie on the way),
 * put the answer in the store, and only then render the app. While the server cannot answer (it is starting, say),
 * the app is shown with the account saved from before, and the question is asked again in the background.
 */
export default function AuthInitializer({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const initialized = useAppSelector((s) => s.auth.initialized);

  const store = useStore<RootState>();

  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;
    /** Set once the server could not answer: the account the app was then shown with, or null for a visitor. */
    let shown: string | null | undefined;
    const restore = () => {
      // Logged out or signed in while waiting: a late answer must not undo that.
      if (shown !== undefined && (store.getState().auth.user?.id ?? null) !== shown) return;
      getMe({ quiet: shown !== undefined })
        .then((user) => !cancelled && dispatch(setCredentials({ user })))
        .catch((error: unknown) => {
          if (cancelled) return;
          if (!isServerUnavailable(error)) return dispatch(shown ? clearCredentials() : setInitialized()); // no session is a normal outcome
          if (shown === undefined) {
            const user = savedAccount();
            shown = user?.id ?? null;
            dispatch(user ? setCredentials({ user }) : setInitialized());
          }
          retry = window.setTimeout(restore, RETRY_MS);
        });
    };
    restore();
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [dispatch, store]);

  // A signed-in tab re-checks its account in the background, and as soon as it is shown again. A blocked account
  // is then signed out within about SESSION_CHECK_MS, without waiting for the person to click something.
  const userId = useAppSelector((s) => s.auth.user?.id);
  useEffect(() => {
    if (!userId) return;
    const check = () => {
      if (document.visibilityState === "visible") getMe().catch(() => undefined); // the API layer handles a block or an expired session
    };
    const timer = window.setInterval(check, SESSION_CHECK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [userId]);

  if (!initialized) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg" role="status" aria-label="Loading">
        <div className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }
  return <>{children}</>;
}
