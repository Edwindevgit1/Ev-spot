import { CheckCheck } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useNotifications } from "../hooks/useNotifications";
import { NotificationList } from "./NotificationList";

/** The card that drops from the navbar bell: the latest few, mark all read, and a link to the full page. */
export function NotificationPanel() {
  const { unreadCount, markAllRead } = useNotifications();
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between px-3 pt-1">
        <p className="eyebrow">Notifications</p>
        {unreadCount > 0 && (
          <button type="button" onClick={markAllRead} className="focus-ring inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium hover:bg-surface-hover">
            <CheckCheck className="size-3.5" /> Mark all read
          </button>
        )}
      </div>
      <div className="max-h-80 overflow-y-auto">
        <NotificationList limit={6} />
      </div>
      <Link to={APP_ROUTES.USER.NOTIFICATIONS} className="focus-ring rounded-xl border-t border-line px-3 py-2.5 text-center text-sm font-medium hover:bg-surface-hover">
        See all
      </Link>
    </div>
  );
}
