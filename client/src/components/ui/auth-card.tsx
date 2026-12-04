import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

interface AuthCardProps {
  /** A small icon for the top of the card. Hidden on short screens to save height. */
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** The card used on sign-in style screens: an icon, a title, a short description, then the form. */
export function AuthCard({ icon, title, description, children, className }: AuthCardProps) {
  return (
    <div className={cn("relative mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-elevated", className)}>
      <div className="relative z-10 mb-4 flex flex-col items-center text-center">
        <div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-line bg-surface-raised text-ink shadow-xs [@media(max-height:799px)]:hidden">
          {icon}
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-ink-secondary">{description}</p>}
      </div>
      {children}
    </div>
  );
}
