import { CheckCheck } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { NotificationList } from "../components/NotificationList";
import { useNotifications } from "../hooks/useNotifications";

export default function Notifications() {
  const { unreadCount, markAllRead } = useNotifications();
  return (
    <div className="grid max-w-xl gap-6">
      <PageHeading eyebrow="Account" title="Notifications" description={unreadCount ? `${unreadCount} unread` : "Nothing new."} />
      <Card className="grid gap-3 !p-3 sm:!p-4">
        {unreadCount > 0 && (
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" leftIcon={<CheckCheck className="size-4" />} onClick={markAllRead}>
              Mark all as read
            </Button>
          </div>
        )}
        <NotificationList />
      </Card>
    </div>
  );
}
