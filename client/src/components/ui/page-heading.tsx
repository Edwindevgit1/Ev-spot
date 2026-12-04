import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

interface PageHeadingProps {
  /** Small uppercase label above the title, such as the section name. */
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  className?: string;
}

/**
 * The page title block used across the app: eyebrow, heading, and a short description.
 * Keeps headings consistent with the GROUNDEDCO system on every page.
 */
export function PageHeading({ eyebrow, title, description, className }: PageHeadingProps) {
  return (
    <header className={cn("grid gap-2", className)}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 className="text-3xl sm:text-4xl">{title}</h1>
      {description && <p className="max-w-prose text-ink-secondary">{description}</p>}
    </header>
  );
}
