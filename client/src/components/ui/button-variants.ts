import { cn } from '../../lib/utils';

export type ButtonVariant =
  | 'default'
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'destructive'
  | 'success'
  | 'link'
  | 'gradient';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

const variantStyles: Record<ButtonVariant, string> = {
  default:
    'bg-[var(--primary)] text-[var(--on-primary)] hover:bg-[var(--primary-hover)] shadow-xs border border-transparent font-medium cursor-pointer',
  primary:
    'bg-[var(--primary)] text-[var(--on-primary)] hover:bg-[var(--primary-hover)] shadow-xs border border-transparent font-medium cursor-pointer',
  secondary:
    'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] cursor-pointer',
  outline:
    'bg-transparent border border-[var(--border-input)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] hover:border-[var(--text-primary)] cursor-pointer',
  ghost:
    'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent cursor-pointer',
  destructive:
    'bg-[var(--status-offline-bg)] border border-[var(--status-offline)] text-[var(--status-offline)] hover:bg-[var(--status-offline)] hover:text-[var(--cream)] cursor-pointer',
  success:
    'bg-[var(--status-available-bg)] border border-[var(--status-available)] text-[var(--status-available)] hover:bg-[var(--status-available)] hover:text-[var(--cream)] cursor-pointer',
  link:
    'bg-transparent text-[var(--text-primary)] underline-offset-4 hover:underline p-0 h-auto border-0 focus-ring shadow-none inline-flex cursor-pointer',
  gradient:
    'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] relative overflow-hidden cursor-pointer',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-[0.6875rem] rounded-lg gap-1.5',
  md: 'h-12 px-5 text-xs rounded-xl gap-2',
  lg: 'h-14 px-6 text-xs rounded-xl gap-2.5',
  icon: 'h-11 w-11 p-0 rounded-xl justify-center shrink-0',
};

/**
 * Label style from the GROUNDEDCO system: bold, small, uppercase, widely tracked.
 * Quiet variants (ghost, link) keep normal sentence-case text.
 */
const labelStyles = (variant: ButtonVariant): string =>
  variant === 'ghost' || variant === 'link'
    ? 'font-medium text-sm tracking-normal normal-case'
    : 'font-bold uppercase tracking-[0.14em]';

/**
 * The button's classes as a function, so a <Link> styled as a button looks exactly like <Button>.
 * Used by Button itself and by pages that need a link that looks like a button.
 */
export const buttonVariants = ({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
}: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean } = {}): string =>
  cn(
    'relative inline-flex items-center justify-center select-none focus-ring transition-colors duration-300',
    variantStyles[variant],
    variant !== 'link' && sizeStyles[size],
    labelStyles(variant),
    fullWidth && 'w-full',
  );
