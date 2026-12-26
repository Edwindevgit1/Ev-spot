import { Navigate } from "react-router";
import { APP_ROUTES } from "../constants/appRoutes";
import { useAppSelector } from "../hooks/reduxHooks";
import { Profile } from "../modules/user";

/** "/profile" is the driver's profile. An owner's is under /owner, where the address says which session to use. */
export default function ProfileRoute() {
  const role = useAppSelector((s) => s.auth.user?.role);
  return role === "owner" ? <Navigate to={APP_ROUTES.USER.OWNER_PROFILE} replace /> : <Profile />;
}
