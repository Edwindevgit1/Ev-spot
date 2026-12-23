import { useEffect, type ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { setCredentials, setInitialized } from "../../../redux/authSlice";

/** How often a signed-in tab asks the server whether its account is still allowed in (e.g. not blocked). */
const SESSION_CHECK_MS = 30_000;
import { getMe } from "../services/auth.service";

/**
 * On every full page load the Redux store starts empty, but the httpOnly cookies may still hold a
 * session. Ask the server who we are (the interceptor refreshes an expired access cookie on the way),
 * put the answer in the store, and only then render the app.
 */
export default function AuthInitializer({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const initialized = useAppSelector((s) => s.auth.initialized);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((user) => !cancelled && dispatch(setCredentials({ user })))
      .catch(() => !cancelled && dispatch(setInitialized())); // no session is a normal outcome
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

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
