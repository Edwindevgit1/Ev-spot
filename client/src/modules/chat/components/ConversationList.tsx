import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { cn } from "../../../lib/utils";
import { istDateTime } from "../../booking/constants/format";
import type { Conversation } from "../chat.types";

export function ConversationList({ conversations, activeId }: { conversations: Conversation[]; activeId?: string }) {
  return (
    <ul className="grid gap-1" aria-label="Conversations">
      {conversations.map((c) => (
        <li key={c.id}>
          <Link
            to={APP_ROUTES.USER.MESSAGE_THREAD.replace(":id", c.id)}
            aria-current={c.id === activeId ? "page" : undefined}
            className={cn("focus-ring grid gap-0.5 rounded-xl px-3 py-2.5 hover:bg-surface-hover", c.id === activeId && "bg-surface-hover")}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate font-semibold">{c.title}</span>
              {c.unread > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-[var(--earth)] px-1 text-[10px] font-bold leading-5 text-[var(--cream)]" aria-label={`${c.unread} unread`}>
                  {c.unread > 9 ? "9+" : c.unread}
                </span>
              )}
            </span>
            {c.role === "owner" && <span className="truncate text-xs text-ink-muted">{c.stationName}</span>}
            {c.lastMessage && (
              <>
                <span className={cn("truncate text-sm", c.unread > 0 ? "font-semibold" : "text-ink-secondary")}>
                  {c.lastMessage.mine ? "You: " : ""}
                  {c.lastMessage.text}
                </span>
                <span className="text-xs text-ink-muted">{istDateTime(c.lastMessage.createdAt)}</span>
              </>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
