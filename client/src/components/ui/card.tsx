import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** "tint" uses the soft accent surface. Use it for one highlighted card, not every card. */
  tone?: "default" | "tint";
}

/**
 * The shared surface for grouped content: a hairline border, a 20px radius and a quiet shadow.
 * Colours come from the theme tokens, so a Card follows light, dark and forest screens.
 */
export function Card({ tone = "default", className, ...props }: CardProps) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line p-5 shadow-[var(--shadow-subtle)] sm:p-6",
        tone === "tint" ? "bg-accent-tint" : "bg-surface",
        className,
      )}
      {...props}
    />
  );
}

/** A small icon tile for the top of a Card. */
export function CardIcon({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("mb-4 grid size-10 place-items-center rounded-xl bg-primary text-on-primary", className)} aria-hidden>
      {children}
    </span>
  );
}
