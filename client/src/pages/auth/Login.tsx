import { Login as LoginCard } from "../../components/ui/login";
import { useEffect, useState } from "react";
import { notify } from "../../lib/notify";
import { useLocation, useNavigate } from "react-router";
import AuthLayout from "../../components/layouts/AuthLayout";
import { APP_ROUTES } from "../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { useAppDispatch } from "../../hooks/reduxHooks";
import { acknowledgeLogout, setCredentials } from "../../redux/authSlice";
import { logIn } from "../../services/auth.service";
import { notifyError } from "../../utils/apiError";

export default function Login() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const [busy, setBusy] = useState(false);

  // Arriving here ends the explicit-logout redirect (see authSlice.loggedOut).
  useEffect(() => {
    dispatch(acknowledgeLogout());
  }, [dispatch]);

  return (
    <AuthLayout>
      <LoginCard
        isLoading={busy}
        onSocialLogin={() => notify.info(AUTH_MESSAGES.GOOGLE_PENDING)}
        onSignUpClick={() => navigate(APP_ROUTES.PUBLIC.SIGNUP, { state: location.state })}
        onSubmit={async ({ email, password }) => {
          setBusy(true);
          try {
            const user = await logIn({ email, password });
            notify.success("Welcome back");
            // PublicRoute sees the user and sends them where they were headed.
            dispatch(setCredentials({ user }));
          } catch (e) {
            notifyError(e, AUTH_MESSAGES.LOGIN_FAILED);
          } finally {
            setBusy(false);
          }
        }}
      />
    </AuthLayout>
  );
}
