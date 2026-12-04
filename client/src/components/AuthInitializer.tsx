import { useEffect, type ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../hooks/reduxHooks";
import { setCredentials, setInitialized } from "../redux/authSlice";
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

  if (!initialized) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg" role="status" aria-label="Loading">
        <div className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }
  return <>{children}</>;
}
