import { useNavigate } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { userLoggedOut } from "../../../redux/authSlice";
import { logOut } from "../services/auth.service";
import { useAppDispatch } from "../../../hooks/reduxHooks";

/** Ends the session. Even if the call fails, this browser stops acting signed in. */
export function useLogout() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  return async () => {
    try {
      await logOut();
    } finally {
      dispatch(userLoggedOut());
      navigate(APP_ROUTES.PUBLIC.LOGIN, { replace: true });
    }
  };
}
