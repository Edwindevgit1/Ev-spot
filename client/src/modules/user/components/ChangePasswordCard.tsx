import { useState } from "react";
import { AlertCircle, CheckCircle2, Lock, Mail } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { SetPasswordCard } from "./SetPasswordCard";
import { Card } from "../../../components/ui/card";
import { Form, FormControl, FormItem, FormLabel, FormMessage, Input } from "../../../components/ui/form";
import { AUTH_MESSAGES } from "../../../constants/messages";
import { notify } from "../../../lib/notify";
import { changePassword } from "../services/user.service";
import { parseApiError } from "../../../utils/apiError";
import { firstFieldErrors } from "../../../utils/validation";
import { resetPasswordFormSchema } from "../../auth/validations/auth.validations";

/** Shown once an account has a password: says so, and lets the person change it with their current one. */
export function ChangePasswordCard() {
  const [open, setOpen] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [wrongCurrent, setWrongCurrent] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setCurrent("");
    setPassword("");
    setConfirmPassword("");
    setFieldErrors({});
    setError(null);
    setWrongCurrent(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const errors: Record<string, string | undefined> = {};
    if (!current) errors.current = "Enter your current password.";
    const parsed = resetPasswordFormSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) Object.assign(errors, firstFieldErrors(parsed.error));
    if (Object.values(errors).some(Boolean)) {
      setFieldErrors(errors);
      return;
    }
    setBusy(true);
    setError(null);
    setWrongCurrent(false);
    try {
      await changePassword(current, password);
      notify.success(AUTH_MESSAGES.PASSWORD_UPDATED);
      close();
    } catch (err) {
      const parsedError = parseApiError(err, AUTH_MESSAGES.GENERIC);
      if (parsedError.code === "CURRENT_PASSWORD_WRONG") {
        setFieldErrors({ current: parsedError.message });
        setWrongCurrent(true);
      } else setError(parsedError.errors ? (Object.values(parsedError.errors)[0] ?? parsedError.message) : parsedError.message);
    } finally {
      setBusy(false);
    }
  };

  // Forgot the current password: the emailed-code flow replaces this form until it is done or cancelled.
  if (forgot)
    return (
      <SetPasswordCard
        mode="forgot"
        onCancel={() => {
          setForgot(false);
          close();
        }}
      />
    );

  const field = (id: string, label: string, value: string, set: (v: string) => void, key: string, auto: string, placeholder?: string) => (
    <FormItem>
      <FormLabel htmlFor={id} required>
        {label}
      </FormLabel>
      <FormControl>
        <Input
          id={id}
          type="password"
          placeholder={placeholder}
          autoComplete={auto}
          showPasswordToggle
          value={value}
          onChange={(e) => {
            set(e.target.value);
            setFieldErrors((p) => ({ ...p, [key]: undefined }));
          }}
          leftIcon={<Lock className="size-4" />}
          error={!!fieldErrors[key]}
          aria-invalid={fieldErrors[key] ? true : undefined}
        />
      </FormControl>
      <FormMessage error={fieldErrors[key]} />
    </FormItem>
  );

  return (
    <Card className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-available" aria-hidden>
            <CheckCircle2 className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold">Password added</h2>
            <p className="text-sm text-ink-secondary">You can log in with your email and password.</p>
          </div>
        </div>
        {!open && (
          <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
            Change
          </Button>
        )}
      </div>

      {open && (
        <Form onSubmit={submit} className="space-y-3 border-t border-line pt-4">
          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-offline/40 bg-offline-bg p-3 text-sm text-offline">
              <AlertCircle className="size-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}
          {field(
            "cur-pw",
            "Current password",
            current,
            (v) => {
              setCurrent(v);
              setWrongCurrent(false);
            },
            "current",
            "current-password",
          )}
          {wrongCurrent ? (
            <div role="alert" className="grid gap-2 rounded-lg border border-offline/40 bg-offline-bg p-3 text-sm">
              <span className="flex items-center gap-2 text-offline">
                <AlertCircle className="size-4 shrink-0" aria-hidden /> That is not your current password.
              </span>
              <Button type="button" variant="primary" size="sm" leftIcon={<Mail className="size-4" />} onClick={() => setForgot(true)}>
                Forgot password? Send a code to my email
              </Button>
            </div>
          ) : (
            <button type="button" onClick={() => setForgot(true)} className="focus-ring -mt-1 rounded text-sm text-ink-secondary underline underline-offset-2 hover:text-ink">
              Forgot your current password?
            </button>
          )}
          {field("chg-pw", "New password", password, setPassword, "password", "new-password", "At least 8 characters")}
          {field("chg-pw2", "Re-enter new password", confirmPassword, setConfirmPassword, "confirmPassword", "new-password", "Re-enter your password")}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" isLoading={busy} loadingText="Saving">
              Update password
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </div>
        </Form>
      )}
    </Card>
  );
}
