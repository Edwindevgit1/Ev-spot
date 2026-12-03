import { Navigate, Outlet, useLocation } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

/** The admin sign-in page. An admin who is already signed in is sent on to where they were headed, or the dashboard. */
export default function AdminPublicRoute() {
  const user = useAppSelector((s) => s.auth.user);
  const location = useLocation();
  if (user?.role === "admin") {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? APP_ROUTES.ADMIN.DASHBOARD} replace />;
  }
  return <Outlet />;
}
