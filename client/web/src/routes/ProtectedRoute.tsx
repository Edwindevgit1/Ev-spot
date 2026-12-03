import { Navigate, Outlet, useLocation } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

/** Signed-in users only. Everyone else goes to login and comes back afterwards. */
export default function ProtectedRoute() {
  const user = useAppSelector((s) => s.auth.user);
  const loggedOut = useAppSelector((s) => s.auth.loggedOut);
  const location = useLocation();
  if (!user) {
    // After an explicit logout there is nothing to return to.
    const state = loggedOut ? undefined : { from: location.pathname + location.search };
    return <Navigate to={APP_ROUTES.PUBLIC.LOGIN} replace state={state} />;
  }
  return <Outlet />;
}
