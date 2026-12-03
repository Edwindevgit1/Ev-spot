import { Navigate, Outlet, useLocation } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

/** Signed-in admins only. Anyone else goes to the admin sign-in page and comes back afterwards. */
export default function AdminRoute() {
  const user = useAppSelector((s) => s.auth.user);
  const loggedOut = useAppSelector((s) => s.auth.loggedOut);
  const location = useLocation();
  if (!user || user.role !== "admin") {
    // After an explicit logout there is nothing to return to.
    const state = loggedOut ? undefined : { from: location.pathname + location.search };
    return <Navigate to={APP_ROUTES.ADMIN.LOGIN} replace state={state} />;
  }
  return <Outlet />;
}
