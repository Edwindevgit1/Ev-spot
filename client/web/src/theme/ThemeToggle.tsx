import { motion } from 'framer-motion'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useId } from 'react'
import { cn } from '../lib/utils'
import { useTheme, type ThemeChoice } from './ThemeProvider'

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light theme', Icon: Sun },
  { value: 'system', label: 'System theme', Icon: Monitor },
  { value: 'dark', label: 'Dark theme', Icon: Moon },
]

/** Segmented radio group with a sliding pill. Native radios give arrow-key support. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme()
  const id = useId()
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn('inline-flex items-center gap-0.5 rounded-full bg-surface-raised p-0.5 shadow-[var(--shadow-subtle)]', className)}
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = theme === value
        return (
          <label
            key={value}
            className={cn(
              'relative grid size-9 cursor-pointer place-items-center rounded-full text-ink-muted transition-colors',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-active',
              active ? 'text-ink' : 'hover:text-ink',
            )}
          >
            <input type="radio" name={`theme-${id}`} value={value} checked={active} onChange={() => setTheme(value)} aria-label={label} className="sr-only" />
            {active && (
              <motion.span
                layoutId={`pill-${id}`}
                className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-subtle)]"
                transition={{ type: 'spring', stiffness: 500, damping: 36 }}
              />
            )}
            <Icon className="relative size-4" aria-hidden />
          </label>
        )
      })}
    </div>
  )
}
