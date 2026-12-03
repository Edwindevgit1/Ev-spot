import { useEffect, type ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../hooks/reduxHooks";
import { setCredentials, setInitialized } from "../redux/authSlice";
import { getAdminMe } from "../services/auth.service";

/** Restores an admin session on page load by asking the server, then renders the app. */
export default function AuthInitializer({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const initialized = useAppSelector((s) => s.auth.initialized);

  useEffect(() => {
    let cancelled = false;
    getAdminMe()
      .then((user) => !cancelled && dispatch(setCredentials({ user })))
      .catch(() => !cancelled && dispatch(setInitialized())); // no session, or not an admin
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  if (!initialized) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg" role="status" aria-label="Loading">
        <div className="size-8 animate-spin rounded-full border-4 border-ink border-t-transparent" />
      </div>
    );
  }
  return <>{children}</>;
}
