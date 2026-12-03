import { Navigate, Outlet, useLocation } from "react-router";
import { useAppSelector } from "../hooks/reduxHooks";
import { getHomeRoute } from "../utils/roleHome";

/** Login and sign-up pages. Someone already signed in is sent on to where they were headed, or home. */
export default function PublicRoute() {
  const user = useAppSelector((s) => s.auth.user);
  const location = useLocation();
  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? getHomeRoute(user)} replace />;
  }
  return <Outlet />;
}
