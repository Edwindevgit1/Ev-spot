import { CircleHelp, Info, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { cn } from "../../../../lib/utils";

/** How current a card is, as the card needs it. */
export type Staleness = "current" | "expired" | "superseded";

const STALE_NOTE: Record<Exclude<Staleness, "current">, string> = {
  expired: "These results have expired. Ask again for a fresh search.",
  superseded: "An earlier answer. A newer one replaced it below.",
};

interface ShellProps {
  icon: LucideIcon;
  title: string;
  /** A short line under the title: what kind of card this is. */
  subtitle?: string;
  staleness?: Staleness;
  /** Extra words for the stale note (what exactly may no longer hold). */
  staleDetail?: string;
  children: ReactNode;
  className?: string;
}

/** The common frame of every agent card: a compact bordered surface with a title, and a plain note when it is not current. */
export function CardShell({ icon: Icon, title, subtitle, staleness = "current", staleDetail, children, className }: ShellProps) {
  const stale = staleness !== "current";
  return (
    <section
      aria-label={title}
      data-staleness={staleness}
      className={cn("w-full min-w-0 overflow-hidden rounded-2xl border border-line bg-surface text-sm text-ink shadow-[var(--shadow-subtle)]", className)}
    >
      <header className="flex items-start gap-2 border-b border-line px-3 py-2">
        <Icon className="mt-0.5 size-4 shrink-0 text-ink-secondary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-sm font-semibold leading-snug">{title}</h3>
          {subtitle && <p className="break-words text-[0.6875rem] text-ink-muted">{subtitle}</p>}
        </div>
      </header>
      {stale && (
        <p role="status" className="border-b border-line bg-busy-bg px-3 py-1.5 text-xs font-medium text-busy">
          {STALE_NOTE[staleness]}
          {staleDetail ? ` ${staleDetail}` : ""}
        </p>
      )}
      <div className={cn("grid gap-2 p-3", stale && "opacity-75")}>{children}</div>
    </section>
  );
}

/** A small labelled fact: "Price  ₹12.00/kWh". Wraps inside narrow panels. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <dt className="text-[0.6875rem] font-medium text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-xs font-medium">{children}</dd>
    </div>
  );
}

/** The owner's own status of a station, always with words. Never described as a live reading. */
export function OwnerStatus({ status }: { status: "available" | "busy" | "offline" }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[0.6875rem] text-ink-muted">
      Owner reports
      <StatusBadge status={status} className="px-2 py-0.5 text-[0.6875rem]" />
    </span>
  );
}

/** A quiet explanatory note. */
export function Note({ children, tone = "info", className }: { children: ReactNode; tone?: "info" | "question"; className?: string }) {
  const Icon = tone === "info" ? Info : CircleHelp;
  return (
    <p className={cn("flex items-start gap-1.5 break-words rounded-lg bg-bg px-2.5 py-1.5 text-xs text-ink-secondary", className)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}
