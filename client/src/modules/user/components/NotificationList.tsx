import { BellOff } from "lucide-react";
import { cn } from "../../../lib/utils";
import { useNotifications } from "../hooks/useNotifications";

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** The notifications themselves. Used by the navbar panel (compact) and the full page. */
export function NotificationList({ limit }: { limit?: number }) {
  const { items, markRead } = useNotifications();
  const shown = limit ? items.slice(0, limit) : items;

  if (shown.length === 0) {
    return (
      <div className="grid justify-items-center gap-2 px-3 py-8 text-center text-sm text-ink-secondary">
        <BellOff className="size-6" aria-hidden />
        No new notifications.
      </div>
    );
  }
  return (
    <ul className="grid gap-1">
      {shown.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => !n.read && markRead(n.id)}
            className={cn("focus-ring flex w-full gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-surface-hover", !n.read && "bg-accent-tint")}
          >
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} aria-hidden />
            <span className="min-w-0">
              <span className="flex items-baseline justify-between gap-2">
                <span className={cn("truncate text-sm", n.read ? "font-medium" : "font-semibold")}>{n.title}</span>
                <span className="shrink-0 text-xs text-ink-muted">{timeAgo(n.createdAt)}</span>
              </span>
              <span className="block text-sm text-ink-secondary">{n.body}</span>
              {!n.read && <span className="sr-only">Unread</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
