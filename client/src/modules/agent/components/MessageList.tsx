import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { ChatMessage } from "../hooks/agentReducer";
import { MessageBubble, type MessageActions } from "./MessageBubble";
import { TypingIndicator } from "./TypingIndicator";
import type { AgentCard, ChatAction } from "../types";
import { interleave } from "./messageRows";

interface Props extends MessageActions {
  messages: ChatMessage[];
  /** The assistant is answering: the typing indicator shows after the last message. */
  sending: boolean;
  /** The list is on screen (the panel is open and this view shown): scroll to the newest message when it comes back. */
  visible?: boolean;
  hasMoreHistory: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  /** Shown when the conversation has no messages. */
  empty?: ReactNode;
  renderCards?: (cards: AgentCard[], message: ChatMessage) => ReactNode;
  /** The conversation's booking and walk-in requests (any order). Each is shown in time order among the messages, by `renderAction`. */
  actions?: readonly ChatAction[];
  renderAction?: (action: ChatAction) => ReactNode;
}

/** The conversation, oldest first, scrolled to the newest message. */
export function MessageList({ messages, sending, visible = true, hasMoreHistory, loadingOlder, onLoadOlder, empty, renderCards, actions: requests = [], renderAction, ...actions }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const rows = interleave(messages, renderAction ? requests : []);
  const last = rows.at(-1);
  const lastKey = last ? (last.kind === "message" ? `${last.message.id}:${last.message.delivery}` : `${last.action.id}:${last.action.status}`) : "";

  // Follow the conversation when something is added at the end (not when older messages are put at the top).
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastKey, sending, visible]);

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
      {rows.length === 0 && !sending ? (
        empty
      ) : (
        <div className="grid gap-3">
          {hasMoreHistory && (
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={loadingOlder}
              className="focus-ring mx-auto inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-surface-hover disabled:opacity-60"
            >
              {loadingOlder && <LoaderCircle className="size-3 animate-spin" aria-hidden />}
              {loadingOlder ? "Loading…" : "Show earlier messages"}
            </button>
          )}
          <ol aria-label="Conversation" aria-live="polite" aria-relevant="additions" className="grid min-w-0 gap-3">
            {rows.map((r) =>
              r.kind === "message" ? (
                <MessageBubble key={r.message.id} message={r.message} renderCards={renderCards} {...actions} />
              ) : (
                <li key={`action:${r.action.id}`} className="flex min-w-0 flex-col items-start">
                  {renderAction!(r.action)}
                </li>
              ),
            )}
          </ol>
          {sending && <TypingIndicator />}
        </div>
      )}
    </div>
  );
}
