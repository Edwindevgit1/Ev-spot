import { LoaderCircle, MessageSquare, Plus, Trash2 } from "lucide-react";
import { cn } from "../../../lib/utils";
import type { AgentError } from "../hooks/agentErrors";
import type { LoadStatus } from "../hooks/agentReducer";
import type { AgentConversation } from "../types";
import { BannerAction, ErrorBanner } from "./ErrorBanner";

const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

interface Props {
  conversations: AgentConversation[];
  activeId: string | null;
  status: LoadStatus;
  error: AgentError | null;
  onOpen: (id: string) => void;
  onNewChat: () => void;
  /** Asks to delete: the panel confirms first. */
  onDelete: (conversation: AgentConversation) => void;
  onReload: () => void;
}

/** The driver's earlier conversations, newest first as the server lists them. Only what the server sends is shown. */
export function ConversationList({ conversations, activeId, status, error, onOpen, onNewChat, onDelete, onReload }: Props) {
  const loading = status === "loading" || status === "idle";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
      <button
        type="button"
        onClick={onNewChat}
        className="focus-ring mb-3 flex w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-sm font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink"
      >
        <Plus className="size-4" aria-hidden /> New chat
      </button>

      {error && (
        <ErrorBanner error={error} className="mb-3">
          <BannerAction onClick={onReload}>Reload</BannerAction>
        </ErrorBanner>
      )}

      {loading && conversations.length === 0 && !error && (
        <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-ink-secondary">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading your chats…
        </p>
      )}

      {status === "ready" && conversations.length === 0 && <p className="py-8 text-center text-sm text-ink-secondary">No earlier chats yet. They show here once you have sent a message.</p>}

      {conversations.length > 0 && (
        // One column that can shrink to the panel: a long title is cut short, and the delete button stays inside the panel.
        <ul aria-label="Your chats" className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {conversations.map((c) => {
            const active = c.id === activeId;
            return (
              <li key={c.id} className={cn("group flex min-w-0 items-center gap-1 rounded-xl border border-transparent", active ? "bg-accent-tint" : "hover:bg-surface-hover")}>
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  aria-current={active ? "true" : undefined}
                  className="focus-ring flex min-w-0 flex-1 items-start gap-2.5 rounded-xl px-3 py-2 text-left"
                >
                  <MessageSquare className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.title}</span>
                    <span className="flex items-center gap-2 text-[0.6875rem] text-ink-muted">
                      <time dateTime={c.lastMessageAt}>{when.format(new Date(c.lastMessageAt))}</time>
                      {c.status === "closed" && <span className="rounded-full border border-line px-1.5 py-px font-semibold">Full</span>}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(c)}
                  aria-label={`Delete chat: ${c.title}`}
                  title="Delete chat"
                  className="focus-ring mr-1 grid size-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-offline-bg hover:text-offline"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
