import { BadgeCheck, Ban, Clock, CircleX } from "lucide-react";
import { cn } from "../../../lib/utils";
import type { SubscriptionStatus } from "../services/subscription.service";

export type DisplayStatus = SubscriptionStatus | "disabled";

const STYLE = {
  active: { label: "Active", Icon: BadgeCheck, style: "bg-[var(--status-available-bg)] text-[var(--status-available)]" },
  pending: { label: "Pending", Icon: Clock, style: "bg-[var(--status-busy-bg)] text-[var(--status-busy)]" },
  expired: { label: "Expired", Icon: CircleX, style: "bg-[var(--status-offline-bg)] text-[var(--status-offline)]" },
  ended: { label: "Ended", Icon: CircleX, style: "border border-line text-ink-secondary" },
  disabled: { label: "Disabled", Icon: Ban, style: "border border-line text-ink-secondary" },
} as const;

/** A subscription or plan status. Always an icon and text together, never colour alone. */
export function SubscriptionStatusBadge({ status, className }: { status: DisplayStatus; className?: string }) {
  const { label, Icon, style } = STYLE[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", style, className)}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}
