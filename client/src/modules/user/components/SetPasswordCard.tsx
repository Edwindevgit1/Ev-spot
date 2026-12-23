import { useEffect, useState } from "react";
import { AlertCircle, KeyRound, Lock, Mail } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { Form, FormControl, FormItem, FormLabel, FormMessage, Input } from "../../../components/ui/form";
import { OtpInput } from "../../../components/ui/otp-input";
import { AUTH_MESSAGES } from "../../../constants/messages";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { notify } from "../../../lib/notify";
import { setCredentials } from "../../../redux/authSlice";
import { requestSetPasswordCode, setPassword } from "../services/user.service";
import { parseApiError } from "../../../utils/apiError";
import { firstFieldErrors } from "../../../utils/validation";
import { resetPasswordFormSchema } from "../../auth/validations/auth.validations";

const RESEND_SECONDS = 30;

/**
 * Two steps: email a code to the account's own address, then enter the code with the new password.
 * "set" is for Google accounts with no password yet. "forgot" is for someone who forgot their current one.
 * The person stays signed in afterwards.
 */
export function SetPasswordCard({ mode = "set", onCancel }: { mode?: "set" | "forgot"; onCancel?: () => void }) {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const [step, setStep] = useState<"start" | "confirm">("start");
  const [code, setCode] = useState("");
  const [password, setPasswordValue] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  if (!user) return null;

  const sendCode = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestSetPasswordCode();
      setStep("confirm");
      setCode("");
      setCooldown(RESEND_SECONDS);
      notify.success(`We sent a code to ${user.email}.`);
    } catch (err) {
      setError(parseApiError(err, AUTH_MESSAGES.GENERIC).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const errors: Record<string, string | undefined> = {};
    if (!/^\d{6}$/.test(code)) errors.code = "Enter the 6-digit code from your email.";
    const parsed = resetPasswordFormSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) Object.assign(errors, firstFieldErrors(parsed.error));
    if (Object.values(errors).some(Boolean)) {
      setFieldErrors(errors);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setPassword(code, password);
      // The server now has a password for this account. Reflect it so this card goes away.
      dispatch(setCredentials({ user: { ...user, hasPassword: true } }));
      notify.success(mode === "forgot" ? AUTH_MESSAGES.PASSWORD_UPDATED : AUTH_MESSAGES.PASSWORD_SET);
      onCancel?.();
    } catch (err) {
      const parsedError = parseApiError(err, AUTH_MESSAGES.GENERIC);
      setError(parsedError.errors ? (Object.values(parsedError.errors)[0] ?? parsedError.message) : parsedError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="grid gap-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-ink-secondary" aria-hidden>
          <KeyRound className="size-5" />
        </span>
        <div>
          <h2 className="font-semibold">{mode === "forgot" ? "Reset your password" : "Set a password"}</h2>
          <p className="text-sm text-ink-secondary">
            {mode === "forgot"
              ? "We will email a code to confirm it is you, then you can choose a new password."
              : "You signed in with Google, so this account has no password yet. Set one to also log in with your email."}
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-offline/40 bg-offline-bg p-3 text-sm text-offline">
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {step === "start" ? (
        <div className="flex gap-2">
          <Button variant="primary" isLoading={busy} loadingText="Sending" leftIcon={!busy ? <Mail className="size-4" /> : undefined} onClick={sendCode}>
            Email me a code
          </Button>
          {onCancel && (
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          )}
        </div>
      ) : (
        <Form onSubmit={submit} className="space-y-3">
          <FormItem>
            <FormLabel required>Code sent to {user.email}</FormLabel>
            <OtpInput
              value={code}
              onChange={(v) => {
                setCode(v);
                setFieldErrors((p) => ({ ...p, code: undefined }));
              }}
              invalid={!!fieldErrors.code}
              autoFocus
            />
            <FormMessage error={fieldErrors.code} />
          </FormItem>
          <FormItem>
            <FormLabel htmlFor="set-pw-new" required>
              New password
            </FormLabel>
            <FormControl>
              <Input
                id="set-pw-new"
                type="password"
                placeholder="At least 8 characters"
                autoComplete="new-password"
                showPasswordToggle
                value={password}
                onChange={(e) => {
                  setPasswordValue(e.target.value);
                  setFieldErrors((p) => ({ ...p, password: undefined }));
                }}
                leftIcon={<Lock className="size-4" />}
                error={!!fieldErrors.password}
                aria-invalid={fieldErrors.password ? true : undefined}
              />
            </FormControl>
            <FormMessage error={fieldErrors.password} />
          </FormItem>
          <FormItem>
            <FormLabel htmlFor="set-pw-confirm" required>
              Re-enter new password
            </FormLabel>
            <FormControl>
              <Input
                id="set-pw-confirm"
                type="password"
                placeholder="Re-enter your password"
                autoComplete="new-password"
                showPasswordToggle
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                }}
                leftIcon={<Lock className="size-4" />}
                error={!!fieldErrors.confirmPassword}
                aria-invalid={fieldErrors.confirmPassword ? true : undefined}
              />
            </FormControl>
            <FormMessage error={fieldErrors.confirmPassword} />
          </FormItem>
          <Button type="submit" variant="primary" fullWidth isLoading={busy} loadingText="Saving">
            Confirm and set password
          </Button>
          <button
            type="button"
            disabled={cooldown > 0 || busy}
            onClick={sendCode}
            className="focus-ring mx-auto block min-h-9 rounded px-2 text-sm text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel} className="focus-ring mx-auto block min-h-9 rounded px-2 text-sm text-ink-secondary hover:text-ink">
              Cancel
            </button>
          )}
        </Form>
      )}
    </Card>
  );
}
