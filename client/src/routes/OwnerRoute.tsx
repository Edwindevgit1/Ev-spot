import { Navigate, Outlet } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";

/** Station owners only. Use inside ProtectedRoute, so the person is already signed in. */
export default function OwnerRoute() {
  const user = useAppSelector((s) => s.auth.user);
  if (user?.role !== "owner") return <Navigate to={APP_ROUTES.PUBLIC.HOME} replace />;
  return <Outlet />;
}
