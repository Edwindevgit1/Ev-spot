import { Navigate, Outlet, useLocation } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";
import { getHomeRoute } from "../utils/roleHome";

/** Pages a signed-in person can still open, to sign in or sign up as someone else, including the steps that follow. */
const OPEN_WHEN_SIGNED_IN: string[] = [APP_ROUTES.PUBLIC.LOGIN, APP_ROUTES.PUBLIC.SIGNUP, APP_ROUTES.PUBLIC.VERIFY_EMAIL, APP_ROUTES.PUBLIC.FORGOT_PASSWORD, APP_ROUTES.PUBLIC.RESET_PASSWORD];

/**
 * Login and sign-up pages. Someone already signed in is sent on to where they were headed, or home.
 * The login, sign-up, code and password pages stay open, so a driver or owner can sign in as a different account on the same tab.
 */
export default function PublicRoute() {
  const user = useAppSelector((s) => s.auth.user);
  const location = useLocation();
  if (user && !OPEN_WHEN_SIGNED_IN.includes(location.pathname)) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? getHomeRoute(user)} replace />;
  }
  return <Outlet />;
}
