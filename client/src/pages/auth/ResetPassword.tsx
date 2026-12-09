import { useState } from "react";
import { AlertCircle, ArrowRight, Lock, ShieldCheck } from "lucide-react";
import { Navigate, useLocation, useNavigate } from "react-router";
import AuthLayout from "../../components/layouts/AuthLayout";
import { AuthCard } from "../../components/ui/auth-card";
import { Button } from "../../components/ui/button";
import { Form, FormControl, FormItem, FormLabel, FormMessage, Input } from "../../components/ui/form";
import { APP_ROUTES } from "../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { notify } from "../../lib/notify";
import { resetPassword } from "../../services/auth.service";
import { parseApiError } from "../../utils/apiError";
import { firstFieldErrors } from "../../utils/validation";
import { resetPasswordFormSchema } from "../../validations/auth.validations";

interface ResetState {
  email?: string;
  /** The one-time token from the verified code. Without it this page has nothing to do. */
  resetToken?: string;
  from?: string;
}

/** Step 3 of a password reset: choose the new password. Reached only after the emailed code was verified. */
export default function ResetPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const { email, resetToken, from } = (location.state as ResetState | null) ?? {};

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Opened directly (a bookmark, a refresh): there is no verified code, so start the reset again.
  if (!email || !resetToken) return <Navigate to={APP_ROUTES.PUBLIC.FORGOT_PASSWORD} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = resetPasswordFormSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      setFieldErrors(firstFieldErrors(parsed.error));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await resetPassword(email, resetToken, parsed.data.password);
      notify.success(AUTH_MESSAGES.PASSWORD_CHANGED);
      navigate(APP_ROUTES.PUBLIC.LOGIN, { replace: true, state: { from } });
    } catch (err) {
      const parsedError = parseApiError(err, AUTH_MESSAGES.GENERIC);
      if (parsedError.code === "RESET_SESSION_INVALID") {
        // The token expired or was already used. The only way forward is a new code.
        notify.error(AUTH_MESSAGES.RESET_SESSION_EXPIRED);
        navigate(APP_ROUTES.PUBLIC.FORGOT_PASSWORD, { replace: true, state: { email, from } });
        return;
      }
      setError(parsedError.errors ? (Object.values(parsedError.errors)[0] ?? parsedError.message) : parsedError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout label="Reset your password">
      <AuthCard icon={<ShieldCheck className="size-5" aria-hidden />} title="Choose a new password" description="Use at least 8 characters. You will log in with it next.">
        {error && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-offline/40 bg-offline-bg p-3 text-sm text-offline">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <Form onSubmit={submit} className="space-y-3">
          <FormItem>
            <FormLabel htmlFor="new-password" required>
              New password
            </FormLabel>
            <FormControl>
              <Input
                id="new-password"
                type="password"
                placeholder="At least 8 characters"
                autoComplete="new-password"
                autoFocus
                showPasswordToggle
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                leftIcon={<Lock className="w-4 h-4" />}
                error={!!fieldErrors.password}
                aria-invalid={fieldErrors.password ? true : undefined}
              />
            </FormControl>
            <FormMessage error={fieldErrors.password} />
          </FormItem>

          <FormItem>
            <FormLabel htmlFor="confirm-password" required>
              Re-enter new password
            </FormLabel>
            <FormControl>
              <Input
                id="confirm-password"
                type="password"
                placeholder="Re-enter your password"
                autoComplete="new-password"
                showPasswordToggle
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                }}
                leftIcon={<Lock className="w-4 h-4" />}
                error={!!fieldErrors.confirmPassword}
                aria-invalid={fieldErrors.confirmPassword ? true : undefined}
              />
            </FormControl>
            <FormMessage error={fieldErrors.confirmPassword} />
          </FormItem>

          <Button type="submit" variant="primary" size="md" fullWidth isLoading={busy} loadingText="Saving" rightIcon={!busy ? <ArrowRight className="size-4" /> : undefined}>
            Change password
          </Button>
        </Form>
      </AuthCard>
    </AuthLayout>
  );
}
