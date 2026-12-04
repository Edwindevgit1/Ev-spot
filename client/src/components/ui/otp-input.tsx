'use client';

import React, { useId, useRef } from 'react';
import { cn } from '../../lib/utils';

export interface OtpInputProps {
  /** Number of boxes. */
  length?: number;
  /** The digits typed so far. Always digits only, never longer than `length`. */
  value: string;
  onChange: (value: string) => void;
  /** Accessible name for the group, e.g. "Verification code". */
  label?: string;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * One box per digit. Entry is sequential: typing, pasting and backspace always keep the digits packed
 * from the left, so `value` never has gaps. Works with paste of a full code and with SMS autofill.
 */
export const OtpInput: React.FC<OtpInputProps> = ({ length = 6, value, onChange, label = 'Verification code', invalid = false, disabled = false, autoFocus = false }) => {
  const uid = useId();
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  const focusBox = (index: number) => {
    const i = Math.max(0, Math.min(index, length - 1));
    requestAnimationFrame(() => refs.current[i]?.focus());
  };

  const setAt = (index: number, digit: string) => {
    const next = (value.slice(0, index) + digit + value.slice(index + 1)).slice(0, length);
    onChange(next);
  };

  return (
    <div role="group" aria-label={label} className="flex justify-center gap-2 sm:gap-2.5">
      {Array.from({ length }, (_, i) => (
        <input
          key={`${uid}-${i}`}
          ref={(el) => {
            refs.current[i] = el;
          }}
          id={i === 0 ? `${uid}-otp` : undefined}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1} of ${length}`}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          autoFocus={autoFocus && i === value.length && i < length}
          value={value[i] ?? ''}
          onFocus={(e) => {
            // Keep focus at the first empty box: boxes after a gap cannot be filled.
            if (i > value.length) {
              e.preventDefault();
              focusBox(value.length);
            } else {
              e.currentTarget.select();
            }
          }}
          onChange={(e) => {
            const digit = e.target.value.replace(/\D/g, '').slice(-1);
            if (!digit) return;
            setAt(i, digit);
            if (i < length - 1) focusBox(i + 1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              if (value[i] !== undefined) {
                onChange(value.slice(0, i) + value.slice(i + 1));
              } else if (i > 0) {
                onChange(value.slice(0, i - 1) + value.slice(i));
                focusBox(i - 1);
              }
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              focusBox(i - 1);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              focusBox(Math.min(i + 1, value.length));
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
            if (!digits) return;
            onChange(digits);
            focusBox(Math.min(digits.length, length - 1));
          }}
          className={cn(
            'h-14 w-11 rounded-xl border bg-surface text-center font-sans text-xl font-semibold tabular-nums text-ink shadow-xs outline-none transition-colors sm:h-14 sm:w-12',
            'focus:border-ink focus:outline-2 focus:outline-offset-2 focus:outline-active',
            'disabled:cursor-not-allowed disabled:opacity-60',
            invalid ? 'border-offline' : 'border-input-line',
          )}
        />
      ))}
    </div>
  );
};
