'use client';

import React, { useId, useState } from 'react';
import { notify } from '../../lib/notify';
import { motion, AnimatePresence } from 'framer-motion';
import { Mail, Lock, ArrowRight, AlertCircle, BatteryCharging } from 'lucide-react';
import { cn } from '../../lib/utils';
import { motionTransitions } from '../../lib/motion-tokens';
import { Button } from './button';
import { Form, FormItem, FormLabel, FormControl, Input } from './form';
import { loginSchema } from '../../validations/auth.validations';
import { firstFieldErrors } from '../../utils/validation';

export interface LoginFormData {
  email: string;
  password: string;
}

export interface LoginProps {
  /** Card header title */
  title?: string;
  /** Card header description / subtitle */
  description?: string;
  /** Custom logo or icon displayed above title */
  logo?: React.ReactNode;
  /** Error message displayed at top of card */
  error?: string | null;
  /** Submission loading state */
  isLoading?: boolean;
  /** Form submission callback */
  onSubmit?: (data: LoginFormData) => void | Promise<void>;
  /** Callback when "Forgot password?" is clicked */
  /** Called with whatever is in the email field, so the next page can start with it filled in. */
  onForgotPassword?: (email: string) => void;
  /** Callback when secondary "Sign up" action is clicked */
  onSignUpClick?: () => void;
  /** Show the Google sign-in button */
  showSocialLogins?: boolean;
  /** Callback when a social login provider is clicked */
  onSocialLogin?: (provider: 'google') => void;
  /** Custom text for sign up link */
  signUpText?: string;
  /** Additional container styling */
  className?: string;
}

export const Login: React.FC<LoginProps> = ({
  title = 'Welcome back',
  description = 'Log in to book chargers and manage your bookings',
  logo = (
    <div className="w-10 h-10 rounded-xl bg-surface-raised border border-line flex items-center justify-center text-ink shadow-xs">
      <BatteryCharging className="w-5 h-5 text-ink" />
    </div>
  ),
  error,
  isLoading = false,
  onSubmit,
  onForgotPassword,
  onSignUpClick,
  showSocialLogins = true,
  onSocialLogin,
  signUpText = "New to EV Spot? Create an account",
  className,
}) => {
  const uid = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [validationErrors, setValidationErrors] = useState<{ email?: string; password?: string }>({});

  const validate = () => {
    const result = loginSchema.safeParse({ email, password });
    const errors: { email?: string; password?: string } = result.success ? {} : firstFieldErrors(result.error);

    setValidationErrors(errors);
    // Every validation message is shown as a toast, one at a time. The fields keep their red border.
    notify.sequence(Object.values(errors).filter((message): message is string => !!message));
    const first = (['email', 'password'] as const).find((k) => errors[k]);
    if (first) requestAnimationFrame(() => document.getElementById(`${uid}-${first}`)?.focus());
    return !first;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    if (onSubmit) {
      onSubmit({ email, password });
    }
  };

  return (
    <div
      className={cn(
        'w-full max-w-md mx-auto rounded-2xl border border-line bg-surface p-4 shadow-elevated relative overflow-hidden transition-all duration-300',
        className
      )}
    >
      {/* Subtle top atmospheric glow */}
      <div
        className="hidden dark:block absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-24 bg-gradient-to-b from-white/5 to-transparent blur-2xl pointer-events-none"
        aria-hidden="true"
      />

      {/* Header */}
      <div className="flex flex-col items-center text-center mb-3 relative z-10">
        {logo && <div className="mb-2.5 [@media(max-height:799px)]:hidden">{logo}</div>}
        <h2 className="text-xl sm:text-2xl font-semibold text-ink tracking-tight">
          {title}
        </h2>
        {description && (
          <p className="text-sm text-ink-secondary mt-1.5 leading-relaxed max-w-xs [@media(max-height:799px)]:hidden">
            {description}
          </p>
        )}
      </div>

      {/* Top Error Alert Banner */}
      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -6, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -6, height: 0 }}
            transition={motionTransitions.springSnappy}
            className="mb-3 overflow-hidden"
          >
            <div role="alert" className="p-3 rounded-lg bg-offline-bg border border-offline/40 text-sm text-offline flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Social Login Options */}
      {showSocialLogins && (
        <div className="space-y-3 mb-3">
          <div className="grid gap-2.5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onSocialLogin?.('google')}
              className="w-full font-normal"
              leftIcon={
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M12.24 10.285V14.4h6.806c-.275 1.765-2.056 5.174-6.806 5.174-4.095 0-7.439-3.389-7.439-7.574s3.344-7.574 7.439-7.574c2.33 0 3.891.989 4.785 1.849l3.254-3.138C18.189 1.186 15.479 0 12.24 0c-6.635 0-12 5.365-12 12s5.365 12 12 12c6.926 0 11.52-4.869 11.52-11.726 0-.788-.085-1.39-.189-1.989H12.24z" />
                </svg>
              }
            >
              Continue with Google
            </Button>
          </div>

          <div className="relative flex items-center justify-center my-2.5">
            <div className="border-t border-line w-full" />
            <span className="bg-surface px-3 eyebrow absolute">
              Or continue with
            </span>
          </div>
        </div>
      )}

      {/* Main Login Form */}
      <Form onSubmit={handleSubmit} className="space-y-2.5">
        {/* Email Field */}
        <FormItem>
          <FormLabel htmlFor={`${uid}-email`} required>Email</FormLabel>
          <FormControl>
            <Input
              id={`${uid}-email`}
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (validationErrors.email) {
                  setValidationErrors((prev) => ({ ...prev, email: undefined }));
                }
              }}
              leftIcon={<Mail className="w-4 h-4" />}
              error={!!validationErrors.email}
              aria-invalid={validationErrors.email ? true : undefined}
            />
          </FormControl>
        </FormItem>

        {/* Password Field */}
        <FormItem>
          <div className="flex items-center justify-between">
            <FormLabel htmlFor={`${uid}-password`} required>Password</FormLabel>
            {onForgotPassword && (
              <button
                type="button"
                onClick={() => onForgotPassword(email)}
                className="inline-flex min-h-11 items-center text-sm text-ink-secondary hover:text-ink transition-colors focus-ring rounded cursor-pointer"
              >
                Forgot password?
              </button>
            )}
          </div>
          <FormControl>
            <Input
              id={`${uid}-password`}
              type="password"
              placeholder="••••••••"
              autoComplete="current-password"
              showPasswordToggle
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (validationErrors.password) {
                  setValidationErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              leftIcon={<Lock className="w-4 h-4" />}
              error={!!validationErrors.password}
              aria-invalid={validationErrors.password ? true : undefined}
            />
          </FormControl>
        </FormItem>

        {/* Submit Button */}
        <Button
          type="submit"
          variant="primary"
          size="md"
          fullWidth
          isLoading={isLoading}
          loadingText="Logging in"
          rightIcon={!isLoading ? <ArrowRight className="w-4 h-4" /> : undefined}
          className="mt-2"
        >
          Log in
        </Button>
      </Form>

      {/* Secondary Action */}
      {onSignUpClick && (
        <div className="mt-3 text-center pt-1.5 border-t border-line">
          <button
            type="button"
            onClick={onSignUpClick}
            className="inline-flex min-h-9 items-center px-2 text-sm text-ink-secondary hover:text-ink transition-colors focus-ring rounded cursor-pointer"
          >
            {signUpText}
          </button>
        </div>
      )}
    </div>
  );
};
