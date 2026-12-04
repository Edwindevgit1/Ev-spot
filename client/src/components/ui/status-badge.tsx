import { CircleCheck, CircleX, Clock } from "lucide-react";
import { cn } from "../../lib/utils";

export type ChargerStatus = "available" | "busy" | "offline";

const STATUS = {
  available: { label: "Available", Icon: CircleCheck, style: "bg-available-bg text-available" },
  busy: { label: "Busy", Icon: Clock, style: "bg-busy-bg text-busy" },
  offline: { label: "Offline", Icon: CircleX, style: "bg-offline-bg text-offline" },
} as const;

/** A charger's status. Always an icon and text together, never colour alone. */
export function StatusBadge({ status, className }: { status: ChargerStatus; className?: string }) {
  const { label, Icon, style } = STATUS[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", style, className)}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}
