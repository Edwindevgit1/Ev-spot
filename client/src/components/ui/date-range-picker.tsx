"use client";

// Date range picker, adapted from EasyUI (https://github.com/Surajmaurya1/easyui, MIT).
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { CalendarDays, ChevronDown, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { Calendar, type DateRange } from "./calendar";

interface Props {
  /** What the dates are, for example "Booking dates". Shown while none is picked, and read out with the button. */
  label: string;
  /** The first and last day as YYYY-MM-DD, or "" when not set. */
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  className?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
// Days are read and written in local parts: toISOString() would move them to the day before in India.
const toDay = (d: Date | null) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "");
const toDate = (day: string) => (day ? new Date(`${day}T00:00:00`) : null);
const format = (day: string) => toDate(day)!.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** One button that opens a calendar to pick a first and a last day. Picking only the first means "from that day on". */
export function DateRangePicker({ label, from, to, onChange, className }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const range: DateRange = { from: toDate(from), to: toDate(to) };
  const text = !from ? label : !to ? `From ${format(from)}` : from === to ? format(from) : `${format(from)} – ${format(to)}`;

  return (
    <MotionConfig reducedMotion="user">
      <div ref={rootRef} className={cn("relative", className)}>
        <button
          ref={triggerRef}
          type="button"
          aria-label={from ? `${label}: ${text}` : label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cn(
            "focus-ring flex h-10 w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-3 text-sm transition-colors hover:border-line-hover",
            open && "border-line-hover",
            from ? "pr-16 font-semibold text-ink" : "pr-10 text-ink-secondary",
          )}
        >
          <CalendarDays className="size-4 shrink-0 text-active" aria-hidden />
          <span className="truncate">{text}</span>
          <ChevronDown className={cn("absolute right-3 size-4 text-ink-muted transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {from && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => {
              onChange("", "");
              triggerRef.current?.focus();
            }}
            className="focus-ring absolute right-9 top-1.5 grid size-7 place-items-center rounded-lg text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}

        <AnimatePresence>
          {open && (
            <motion.div
              role="dialog"
              aria-label={`Choose ${label.toLowerCase()}`}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="absolute left-0 top-full z-30 mt-2 w-max rounded-2xl border border-line bg-surface-raised shadow-lg"
            >
              <Calendar
                value={range}
                onChange={(r) => {
                  onChange(toDay(r.from), toDay(r.to));
                  if (r.from && r.to) {
                    setOpen(false);
                    triggerRef.current?.focus();
                  }
                }}
              />
              <p className="border-t border-line px-3 py-2 text-xs text-ink-muted">{from && !to ? "Now pick the last day." : "Pick the first day, then the last."}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
