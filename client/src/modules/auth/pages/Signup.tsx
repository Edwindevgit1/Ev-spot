import { SignUp } from "../components/sign-up";
import { cn } from "../../../lib/utils";
import { Car, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { notify } from "../../../lib/notify";
import { useLocation, useNavigate } from "react-router";
import AuthLayout from "../components/AuthLayout";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../../constants/messages";
import { useAppDispatch } from "../../../hooks/reduxHooks";
import { acknowledgeLogout } from "../../../redux/authSlice";
import { googleSignUp, signUp } from "../services/auth.service";
import { useGoogleSignIn } from "../hooks/useGoogleSignIn";
import type { SignupData } from "../../../types/auth.types";
import { parseApiError, wasShown } from "../../../utils/apiError";

const ROLES = [
  { v: "user", label: "Driver", hint: "Find and book chargers", Icon: Car },
  { v: "owner", label: "Station owner", hint: "Needs admin approval", Icon: Store },
] as const;

export default function Signup() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const [role, setRole] = useState<SignupData["role"]>("user");
  const [busy, setBusy] = useState(false);

  // Arriving here ends the explicit-logout redirect (see authSlice.loggedOut).
  useEffect(() => {
    dispatch(acknowledgeLogout());
  }, [dispatch]);

  // Google sign-up creates a driver account. Owners need a mobile number, so they sign up with email.
  // Like email sign-up, it then goes to the code page, and the account is saved once the code is entered.
  const google = useGoogleSignIn(async (accessToken) => {
    setBusy(true);
    try {
      const result = await googleSignUp(accessToken, "user");
      navigate(APP_ROUTES.PUBLIC.VERIFY_EMAIL, { state: { email: result.email, from: (location.state as { from?: string } | null)?.from } });
    } catch (e) {
      // An account that already exists gets "...Try logging in." here.
      const err = parseApiError(e, AUTH_MESSAGES.GOOGLE_FAILED);
      notify.error(err.message);
    } finally {
      setBusy(false);
    }
  });

  return (
    <AuthLayout label="Create your account">
      <SignUp
        isLoading={busy}
        requireTerms={false}
        showPhone={role === "owner"}
        onSocialSignUp={() => (role === "owner" ? notify.info(AUTH_MESSAGES.GOOGLE_OWNER_NEEDS_EMAIL) : google.start())}
        onSignInClick={() => navigate(APP_ROUTES.PUBLIC.LOGIN, { state: location.state })}
        topSlot={
          <fieldset className="grid gap-2">
            <legend className="eyebrow mb-1">I am a</legend>
            <div className="grid grid-cols-2 gap-2">
              {ROLES.map(({ v, label, hint, Icon }) => (
                <label
                  key={v}
                  className={cn(
                    "relative flex min-h-12 cursor-pointer flex-col gap-0 rounded-xl border p-2 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-active",
                    role === v ? "border-ink bg-surface-raised" : "border-input-line hover:bg-surface-hover",
                  )}
                >
                  <input type="radio" name="role" value={v} checked={role === v} onChange={() => setRole(v)} className="sr-only" />
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </span>
                  <span className="text-xs text-ink-muted">{hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
        }
        onSubmit={async ({ name, email, password, phone }) => {
          setBusy(true);
          try {
            const result = await signUp({ name, email, password, role, ...(role === "owner" ? { phone } : {}) });
            // No session yet: the account is unverified. The code page takes over, then the login page.
            navigate(APP_ROUTES.PUBLIC.VERIFY_EMAIL, { state: { email: result.email, from: (location.state as { from?: string } | null)?.from } });
          } catch (e) {
            const err = parseApiError(e, AUTH_MESSAGES.SIGNUP_FAILED);
            // Field problems the card can point at (e.g. email taken) are shown as a toast with the field's text.
            if (!wasShown(e)) notify.error((err.errors && Object.values(err.errors)[0]) || err.message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </AuthLayout>
  );
}
