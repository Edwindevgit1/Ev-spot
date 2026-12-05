import { Login as LoginCard } from "../../components/ui/login";
import { useEffect, useState } from "react";
import { notify } from "../../lib/notify";
import { useLocation, useNavigate } from "react-router";
import AuthLayout from "../../components/layouts/AuthLayout";
import { APP_ROUTES } from "../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { useGoogleSignIn } from "../../hooks/useGoogleSignIn";
import { useAppDispatch } from "../../hooks/reduxHooks";
import { acknowledgeLogout, setCredentials } from "../../redux/authSlice";
import { googleLogIn, logIn } from "../../services/auth.service";
import { notifyError } from "../../utils/apiError";
import { welcomeMessage } from "../../utils/welcome";
import { getHomeRoute } from "../../utils/roleHome";
import type { AuthUser } from "../../types/auth.types";

export default function Login() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const [busy, setBusy] = useState(false);
  const from = (location.state as { from?: string } | null)?.from;

  /** Signing in from this page replaces any session on the tab, so go to where this account belongs. */
  const signedIn = (user: AuthUser) => {
    dispatch(setCredentials({ user }));
    navigate(from ?? getHomeRoute(user), { replace: true });
  };

  // Arriving here ends the explicit-logout redirect (see authSlice.loggedOut).
  useEffect(() => {
    dispatch(acknowledgeLogout());
  }, [dispatch]);

  const google = useGoogleSignIn(async (accessToken) => {
    setBusy(true);
    try {
      const user = await googleLogIn(accessToken);
      notify.success(welcomeMessage(user));
      signedIn(user);
    } catch (e) {
      notifyError(e, AUTH_MESSAGES.GOOGLE_FAILED);
    } finally {
      setBusy(false);
    }
  });

  return (
    <AuthLayout label="Sign in">
      <LoginCard
        isLoading={busy}
        onSocialLogin={() => google.start()}
        onForgotPassword={(email) =>
          navigate(APP_ROUTES.PUBLIC.FORGOT_PASSWORD, { state: { email, from: (location.state as { from?: string } | null)?.from } })
        }
        onSignUpClick={() => navigate(APP_ROUTES.PUBLIC.SIGNUP, { state: location.state })}
        onSubmit={async ({ email, password }) => {
          setBusy(true);
          try {
            const user = await logIn({ email, password });
            notify.success(welcomeMessage(user));
            signedIn(user);
          } catch (e) {
            const parsed = notifyError(e, AUTH_MESSAGES.LOGIN_FAILED);
            // An account that never finished verification gets the code page, not a dead end.
            if (parsed.code === "EMAIL_NOT_VERIFIED") {
              navigate(APP_ROUTES.PUBLIC.VERIFY_EMAIL, { state: { email, from: (location.state as { from?: string } | null)?.from } });
            }
          } finally {
            setBusy(false);
          }
        }}
      />
    </AuthLayout>
  );
}
