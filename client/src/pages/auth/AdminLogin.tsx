import { Login } from "../../components/ui/login";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { notify } from "../../lib/notify";
import AuthLayout from "../../components/layouts/AuthLayout";
import { AUTH_MESSAGES } from "../../constants/messages";
import { useAppDispatch } from "../../hooks/reduxHooks";
import { acknowledgeLogout, setCredentials } from "../../redux/authSlice";
import { adminLogIn } from "../../services/auth.service";
import { notifyError } from "../../utils/apiError";

export default function AdminLogin() {
  const dispatch = useAppDispatch();
  const [busy, setBusy] = useState(false);

  // Arriving here ends the explicit-logout redirect (see authSlice.loggedOut).
  useEffect(() => {
    dispatch(acknowledgeLogout());
  }, [dispatch]);

  return (
    <AuthLayout label="Admin portal">
      <Login
        title="Admin sign in"
        description="Restricted to EV Spot administrators"
        logo={
          <div className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface-raised text-ink shadow-xs">
            <ShieldCheck className="size-5" aria-hidden />
          </div>
        }
        showSocialLogins={false}
        isLoading={busy}
        onSubmit={async ({ email, password }) => {
          setBusy(true);
          try {
            const user = await adminLogIn({ email, password });
            notify.success("Signed in");
            // AdminPublicRoute sees the admin and sends them to the dashboard.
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
