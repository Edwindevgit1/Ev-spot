'use client';

import React, { useId, useState } from 'react';
import { notify } from '../../lib/notify';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Mail, Phone, Lock, ArrowRight, AlertCircle, BatteryCharging } from 'lucide-react';
import { cn } from '../../lib/utils';
import { motionTransitions } from '../../lib/motion-tokens';
import { Button } from './button';
import { Form, FormItem, FormLabel, FormControl, Input, Checkbox } from './form';

export interface SignUpFormData {
  phone?: string;
  name: string;
  email: string;
  password: string;
  confirmPassword?: string;
  agreeToTerms: boolean;
}

export interface SignUpProps {
  /** Card header title */
  title?: string;
  /** Card header description / subtitle */
  description?: string;
  /** Custom logo or icon displayed above title */
  logo?: React.ReactNode;
  /** Server error message */
  error?: string | null;
  /** Submission loading state */
  isLoading?: boolean;
  /** Form submission callback */
  onSubmit?: (data: SignUpFormData) => void | Promise<void>;
  /** Callback when "Sign in" redirect link is clicked */
  onSignInClick?: () => void;
  /** Show social sign-up SSO buttons */
  showSocialSignUp?: boolean;
  /** Callback when social login provider is clicked */
  onSocialSignUp?: (provider: 'google') => void;
  /** Require password confirmation field */
  requireConfirmPassword?: boolean;
  /** Owners must give a mobile number. */
  showPhone?: boolean;
  /** Custom terms of service link URL or text */
  termsText?: React.ReactNode;
  /** Custom text for switch to sign in */
  signInText?: string;
  /** Hide the Terms checkbox until Terms and Privacy pages exist. */
  requireTerms?: boolean;
  /** Extra content above the name field, e.g. an account type choice. */
  topSlot?: React.ReactNode;
  /** Additional container styling */
  className?: string;
}

export const SignUp: React.FC<SignUpProps> = ({
  title = 'Create an account',
  description = 'Find chargers, book hours and get help when your battery is low',
  logo = (
    <div className="w-10 h-10 rounded-xl bg-surface-raised border border-line flex items-center justify-center text-ink shadow-xs">
      <BatteryCharging className="w-5 h-5 text-ink" />
    </div>
  ),
  error,
  isLoading = false,
  onSubmit,
  onSignInClick,
  showSocialSignUp = true,
  onSocialSignUp,
  requireConfirmPassword = true,
  showPhone = false,
  requireTerms = true,
  topSlot,
  termsText = (
    <span>
      I agree to the{' '}
      <a href="#terms" className="text-ink underline underline-offset-2 hover:text-ink">
        Terms of Service
      </a>{' '}
      and{' '}
      <a href="#privacy" className="text-ink underline underline-offset-2 hover:text-ink">
        Privacy Policy
      </a>
    </span>
  ),
  signInText = 'Already have an account? Log in',
  className,
}) => {
  const [name, setName] = useState('');
  const uid = useId();
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeToTerms, setAgreeToTerms] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | undefined>>({});

  // Password strength calculation
  const getPasswordStrength = (pass: string) => {
    if (!pass) return 0;
    let score = 0;
    if (pass.length >= 8) score += 1;
    if (/[A-Z]/.test(pass)) score += 1;
    if (/[0-9]/.test(pass)) score += 1;
    if (/[^A-Za-z0-9]/.test(pass)) score += 1;
    return score; // 0 to 4
  };

  const strength = getPasswordStrength(password);
  const strengthLabels = ['Weak', 'Fair', 'Good', 'Strong'];

  const validate = () => {
    const errors: Record<string, string> = {};

    if (!name.trim()) {
      errors.name = 'Full name is required';
    }

    if (!email.trim()) {
      errors.email = 'Email address is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Please enter a valid email address';
    }

    if (showPhone) {
      const digits = phone.replace(/[\s-]/g, '');
      if (!digits) errors.phone = 'Enter your mobile number';
      else if (!/^\+?[0-9]{10,15}$/.test(digits)) errors.phone = 'Enter a valid mobile number (10 to 15 digits)';
    }

    if (!password) {
      errors.password = 'Password is required';
    } else if (password.length < 8) {
      errors.password = 'Password must be at least 8 characters';
    }

    if (requireConfirmPassword) {
      if (!confirmPassword) {
        errors.confirmPassword = 'Please confirm your password';
      } else if (confirmPassword !== password) {
        errors.confirmPassword = 'Passwords do not match';
      }
    }

    if (requireTerms && !agreeToTerms) {
      errors.terms = 'You must accept the terms and conditions';
    }

    setValidationErrors(errors);
    // Every validation message is shown as a toast, one at a time. The fields keep their red border.
    notify.sequence(Object.values(errors).filter((message): message is string => !!message));
    const first = (['name', 'email', 'phone', 'password', 'confirmPassword'] as const).find((k) => errors[k]);
    if (first) requestAnimationFrame(() => document.getElementById(`${uid}-${first}`)?.focus());
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    if (onSubmit) {
      onSubmit({ name, email, password, confirmPassword, agreeToTerms, ...(showPhone ? { phone } : {}) });
    }
  };

  return (
    <div
      className={cn(
        'w-full max-w-md mx-auto rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-elevated relative overflow-hidden transition-all duration-300',
        className
      )}
    >
      {/* Top subtle atmospheric glow */}
      <div
        className="hidden dark:block absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-24 bg-gradient-to-b from-white/5 to-transparent blur-2xl pointer-events-none"
        aria-hidden="true"
      />

      {/* Header */}
      <div className="flex flex-col items-center text-center mb-4 relative z-10">
        {logo && <div className="mb-2 [@media(max-height:799px)]:hidden">{logo}</div>}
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

      {/* Social Sign Up Options */}
      {showSocialSignUp && (
        <div className="space-y-2.5 mb-3">
          <div className="grid gap-2.5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onSocialSignUp?.('google')}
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

          <div className="relative flex items-center justify-center my-3">
            <div className="border-t border-line w-full" />
            <span className="bg-surface px-3 text-xs uppercase font-mono tracking-widest text-ink-muted absolute">
              Or sign up with email
            </span>
          </div>
        </div>
      )}

      {/* Main Sign-Up Form */}
      <Form onSubmit={handleSubmit} className="space-y-2.5">
        {topSlot}

        {/* Full Name */}
        <FormItem>
          <FormLabel htmlFor={`${uid}-name`} required>Full Name</FormLabel>
          <FormControl>
            <Input
              id={`${uid}-name`}
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (validationErrors.name) {
                  setValidationErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              leftIcon={<User className="w-4 h-4" />}
              error={!!validationErrors.name}
              aria-invalid={validationErrors.name ? true : undefined}
            />
          </FormControl>
        </FormItem>

        {/* Email and mobile number sit side by side for owners, to keep the card short. */}
        <div className={showPhone ? "grid gap-2.5 sm:grid-cols-2" : "grid gap-2.5"}>
        {/* Email Address */}
        <FormItem>
          <FormLabel htmlFor={`${uid}-email`} required>Email Address</FormLabel>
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

        {showPhone && (
          <FormItem>
            <FormLabel htmlFor={`${uid}-phone`} required>Mobile Number</FormLabel>
            <FormControl>
              <Input
                id={`${uid}-phone`}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                leftIcon={<Phone className="w-4 h-4" />}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (validationErrors.phone) {
                    setValidationErrors((prev) => ({ ...prev, phone: undefined }));
                  }
                }}
                error={!!validationErrors.phone}
                aria-invalid={validationErrors.phone ? true : undefined}
              />
            </FormControl>
          </FormItem>
        )}

        </div>
        {/* Password and confirmation sit side by side on wide screens, to keep the card short. */}
        <div className="grid gap-2.5 sm:grid-cols-2">
        {/* Password */}
        <FormItem>
          <FormLabel htmlFor={`${uid}-password`} required>Password</FormLabel>
          <FormControl>
            <Input
              id={`${uid}-password`}
              type="password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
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

          {/* Password Strength Indicator */}
          {password.length > 0 && (
            <div className="pt-1.5 space-y-1" aria-live="polite">
              <div className="flex gap-1 h-1" aria-hidden="true">
                {[1, 2, 3, 4].map((step) => (
                  <div
                    key={step}
                    className={cn(
                      'flex-1 rounded-full transition-colors duration-200',
                      strength >= step
                        ? step === 1
                          ? 'bg-offline'
                          : step === 2
                          ? 'bg-busy'
                          : step === 3
                          ? 'bg-active'
                          : 'bg-available'
                        : 'bg-surface-raised'
                    )}
                  />
                ))}
              </div>
              <div className="flex justify-between items-center text-xs font-mono text-ink-muted">
                <span>Strength</span>
                <span className="text-ink-secondary">{strengthLabels[strength - 1] || 'Weak'}</span>
              </div>
            </div>
          )}
        </FormItem>

        {/* Confirm Password */}
        {requireConfirmPassword && (
          <FormItem>
            <FormLabel htmlFor={`${uid}-confirmPassword`} required>Confirm Password</FormLabel>
            <FormControl>
              <Input
                id={`${uid}-confirmPassword`}
                type="password"
                placeholder="Re-enter your password"
                autoComplete="new-password"
                showPasswordToggle
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (validationErrors.confirmPassword) {
                    setValidationErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                  }
                }}
                leftIcon={<Lock className="w-4 h-4" />}
                error={!!validationErrors.confirmPassword}
              aria-invalid={validationErrors.confirmPassword ? true : undefined}
              />
            </FormControl>
          </FormItem>
        )}
        </div>

        {/* Terms Agreement Checkbox */}
        {requireTerms && (
        <div className="pt-1">
          <Checkbox
            label={termsText}
            checked={agreeToTerms}
            onChange={(e) => {
              setAgreeToTerms(e.target.checked);
              if (validationErrors.terms) {
                setValidationErrors((prev) => ({ ...prev, terms: undefined }));
              }
            }}
          />
        </div>
        )}

        {/* Submit Button */}
        <Button
          type="submit"
          variant="primary"
          size="md"
          fullWidth
          isLoading={isLoading}
          loadingText="Creating account"
          rightIcon={!isLoading ? <ArrowRight className="w-4 h-4" /> : undefined}
          className="mt-3"
        >
          Create account
        </Button>
      </Form>

      {/* Secondary Action */}
      {onSignInClick && (
        <div className="mt-4 text-center pt-3 border-t border-line">
          <button
            type="button"
            onClick={onSignInClick}
            className="inline-flex min-h-11 items-center px-2 text-sm text-ink-secondary hover:text-ink transition-colors focus-ring rounded cursor-pointer"
          >
            {signInText}
          </button>
        </div>
      )}
    </div>
  );
};
