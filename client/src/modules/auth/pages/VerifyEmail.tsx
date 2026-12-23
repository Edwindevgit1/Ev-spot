import { useState } from "react";
import { ArrowRight, Mail, AlertCircle } from "lucide-react";
import { Navigate, useLocation, useNavigate } from "react-router";
import AuthLayout from "../components/AuthLayout";
import { Button } from "../../../components/ui/button";
import { OtpInput } from "../../../components/ui/otp-input";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../../constants/messages";
import { useCountdown } from "../../../hooks/useCountdown";
import { verifyCodeSchema } from "../validations/auth.validations";
import { notify } from "../../../lib/notify";
import { forgotPassword, resendVerificationCode, verifyEmail, verifyResetCode } from "../services/auth.service";
import { notifyError, parseApiError } from "../../../utils/apiError";

/** Matches the server's 30-second resend cooldown. */
const RESEND_SECONDS = 30;
const CODE_LENGTH = 6;

interface VerifyState {
  email?: string;
  /** "signup" (the default) verifies a new account. "reset" is step 2 of a password reset. */
  purpose?: "signup" | "reset";
  /** Where the user was headed before signing in, passed on to the login page. */
  from?: string;
}

export default function VerifyEmail() {
  const navigate = useNavigate();
  const location = useLocation();
  const { email, from, purpose } = (location.state as VerifyState | null) ?? {};
  const isReset = purpose === "reset";

  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A code was just sent (by sign-up or login), so the first resend waits the full 30 seconds.
  const { seconds, restart } = useCountdown(RESEND_SECONDS);

  // Opened without an email (e.g. a bookmarked URL): nothing to verify, so start again from the right place.
  if (!email) return <Navigate to={isReset ? APP_ROUTES.PUBLIC.FORGOT_PASSWORD : APP_ROUTES.PUBLIC.SIGNUP} replace />;

  const submit = async (value: string) => {
    if (busy || !verifyCodeSchema.safeParse({ code: value }).success) return;
    setBusy(true);
    setError(null);
    try {
      if (isReset) {
        // The code proves who is resetting. The one-time token it returns unlocks the new-password page.
        const resetToken = await verifyResetCode(email, value);
        navigate(APP_ROUTES.PUBLIC.RESET_PASSWORD, { replace: true, state: { email, resetToken, from } });
        return;
      }
      await verifyEmail(email, value);
      notify.success(AUTH_MESSAGES.EMAIL_VERIFIED);
      // The account is verified; the user logs in next, and their destination is kept.
      navigate(APP_ROUTES.PUBLIC.LOGIN, { replace: true, state: { from } });
    } catch (e) {
      // Wrong, expired or locked codes are shown here, next to the boxes, so the user can fix the entry.
      setError(parseApiError(e, AUTH_MESSAGES.GENERIC).message);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setError(null);
    try {
      await (isReset ? forgotPassword(email) : resendVerificationCode(email));
      notify.success("A new code is on its way.");
      restart();
    } catch (e) {
      // A cooldown or a rate limit: the server's message says how long to wait.
      const parsed = notifyError(e, AUTH_MESSAGES.GENERIC);
      setError(parsed.message);
      if (parsed.code === "RESEND_COOLDOWN") restart();
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout label={isReset ? "Reset your password" : "Verify your email"}>
      <div className="relative mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-elevated transition-all duration-300">
        <div className="relative z-10 mb-4 flex flex-col items-center text-center">
          <div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-line bg-surface-raised text-ink shadow-xs [@media(max-height:799px)]:hidden">
            <Mail className="size-5" aria-hidden />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">{isReset ? "Check your email" : "Verify your email"}</h1>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-ink-secondary">
            Enter the 6-digit code we sent to <span className="break-all font-medium text-ink">{email}</span>
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-offline/40 bg-offline-bg p-3 text-sm text-offline">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(code);
          }}
          className="space-y-4"
        >
          <OtpInput
            value={code}
            onChange={(next) => {
              setCode(next);
              setError(null);
              // Typing or pasting the last digit submits, so the user does not need to press the button.
              if (next.length === CODE_LENGTH) void submit(next);
            }}
            invalid={!!error}
            disabled={busy}
            autoFocus
          />

          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            isLoading={busy}
            loadingText="Verifying"
            rightIcon={!busy ? <ArrowRight className="size-4" /> : undefined}
            disabled={code.length !== CODE_LENGTH}
          >
            {isReset ? "Verify code" : "Verify email"}
          </Button>
        </form>

        <div className="mt-4 border-t border-line pt-3 text-center text-sm text-ink-secondary">
          <span>Didn&apos;t get the code? </span>
          {seconds > 0 ? (
            <span aria-live="polite" className="tabular-nums text-ink-muted">
              Resend in {seconds}s
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void resend()}
              disabled={resending}
              className="focus-ring inline-flex min-h-9 cursor-pointer items-center rounded px-2 font-medium text-ink transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
            >
              {resending ? "Sending..." : "Resend code"}
            </button>
          )}
        </div>

        <div className="mt-1 text-center">
          <button
            type="button"
            onClick={() => (isReset ? navigate(APP_ROUTES.PUBLIC.FORGOT_PASSWORD, { replace: true, state: { email, from } }) : navigate(APP_ROUTES.PUBLIC.SIGNUP, { replace: true }))}
            className="focus-ring inline-flex min-h-9 cursor-pointer items-center rounded px-2 text-sm text-ink-secondary transition-colors hover:text-ink"
          >
            Use a different email
          </button>
        </div>
      </div>
    </AuthLayout>
  );
}
