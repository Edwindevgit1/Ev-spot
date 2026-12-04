import { useState } from "react";
import { ArrowRight, KeyRound, Mail } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import AuthLayout from "../../components/layouts/AuthLayout";
import { AuthCard } from "../../components/ui/auth-card";
import { Button } from "../../components/ui/button";
import { Form, FormControl, FormItem, FormLabel, FormMessage, Input } from "../../components/ui/form";
import { APP_ROUTES } from "../../constants/appRoutes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { forgotPassword } from "../../services/auth.service";
import { parseApiError } from "../../utils/apiError";
import { firstFieldErrors } from "../../utils/validation";
import { forgotPasswordSchema } from "../../validations/auth.validations";

interface ForgotState {
  /** The email the user had typed on the login page, so they do not type it again. */
  email?: string;
  from?: string;
}

/** Step 1 of a password reset: confirm the email and send the code. */
export default function ForgotPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const { email: initialEmail = "", from } = (location.state as ForgotState | null) ?? {};

  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(firstFieldErrors(parsed.error).email ?? AUTH_MESSAGES.GENERIC);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await forgotPassword(parsed.data.email);
      // The code page is the same one sign-up uses. "reset" tells it which step comes next.
      navigate(APP_ROUTES.PUBLIC.VERIFY_EMAIL, { state: { email: parsed.data.email, purpose: "reset", from } });
    } catch (err) {
      setError(parseApiError(err, AUTH_MESSAGES.GENERIC).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout label="Reset your password">
      <AuthCard
        icon={<KeyRound className="size-5" aria-hidden />}
        title="Forgot your password?"
        description="Enter your email and we will send you a 6-digit code."
      >
        <Form onSubmit={submit} className="space-y-3">
          <FormItem>
            <FormLabel htmlFor="forgot-email" required>Email</FormLabel>
            <FormControl>
              <Input
                id="forgot-email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
                leftIcon={<Mail className="w-4 h-4" />}
                error={!!error}
                aria-invalid={error ? true : undefined}
              />
            </FormControl>
            <FormMessage error={error} />
          </FormItem>

          <Button type="submit" variant="primary" size="md" fullWidth isLoading={busy} loadingText="Sending" rightIcon={!busy ? <ArrowRight className="size-4" /> : undefined}>
            Send OTP
          </Button>
        </Form>

        <div className="mt-2.5 border-t border-line pt-1 text-center">
          <button
            type="button"
            onClick={() => navigate(APP_ROUTES.PUBLIC.LOGIN, { state: { from } })}
            className="focus-ring inline-flex min-h-9 cursor-pointer items-center rounded px-2 text-sm text-ink-secondary transition-colors hover:text-ink"
          >
            Back to log in
          </button>
        </div>
      </AuthCard>
    </AuthLayout>
  );
}
