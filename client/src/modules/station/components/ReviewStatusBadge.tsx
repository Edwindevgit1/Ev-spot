import { BadgeCheck, Clock, MessageSquareWarning, XCircle } from "lucide-react";
import { cn } from "../../../lib/utils";
import type { ReviewStatus } from "../services/station.service";

const REVIEW = {
  pending: { label: "Awaiting review", Icon: Clock, style: "bg-[var(--status-busy-bg)] text-[var(--status-busy)]" },
  approved: { label: "Approved", Icon: BadgeCheck, style: "bg-[var(--status-available-bg)] text-[var(--status-available)]" },
  needs_correction: { label: "Needs correction", Icon: MessageSquareWarning, style: "border border-line text-ink-secondary" },
  rejected: { label: "Rejected", Icon: XCircle, style: "border border-line text-ink-secondary" },
} as const;

/** Where a station is in admin review. Always an icon and text together. */
export function ReviewStatusBadge({ status, className }: { status: ReviewStatus; className?: string }) {
  const { label, Icon, style } = REVIEW[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", style, className)}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}
