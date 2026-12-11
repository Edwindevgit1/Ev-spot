import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import type { ChatMessage } from "../hooks/agentReducer";
import type { AgentCard } from "../types";
import { BannerAction, ErrorBanner } from "./ErrorBanner";

/** Seconds until `notBefore` (epoch ms), counting down once a second; 0 when there is no wait. */
function useWaitSeconds(notBefore: number | null | undefined): number {
  const remaining = (): number => (notBefore ? Math.max(0, Math.ceil((notBefore - Date.now()) / 1000)) : 0);
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    if (!notBefore || notBefore <= Date.now()) return;
    const id = setInterval(() => {
      setSeconds(remaining());
      if (Date.now() >= notBefore) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notBefore]);
  return seconds;
}

export interface MessageActions {
  onRetry: (clientMessageId: string) => void;
  onDiscard: (clientMessageId: string) => void;
  /** For a conversation that is closed or gone: carry the failed message to a new chat. */
  onMoveToNewChat: (clientMessageId: string) => void;
}

interface Props extends MessageActions {
  message: ChatMessage;
  /**
   * Where the cards of an assistant message go (station results, availability, slots, comparison). Not used yet: the text
   * of every reply already states the same facts, so nothing is missing without cards.
   */
  renderCards?: (cards: AgentCard[], message: ChatMessage) => ReactNode;
}

/** One message. The text is shown as plain text (never as HTML), keeping its line breaks, and wraps inside the panel. */
export function MessageBubble({ message, renderCards, onRetry, onDiscard, onMoveToNewChat }: Props) {
  const mine = message.role === "user";
  const failed = message.delivery === "failed";
  const sending = message.delivery === "sending";
  const waitSec = useWaitSeconds(message.retryNotBefore);
  const id = message.clientMessageId;
  const error = message.error;

  return (
    <li className={cn("flex min-w-0 flex-col gap-1", mine ? "items-end" : "items-start")}>
      <div
        className={cn(
          "min-w-0 max-w-[88%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed",
          mine ? "rounded-br-md bg-primary text-on-primary" : "rounded-bl-md border border-line bg-surface text-ink",
          sending && "opacity-70",
          failed && "opacity-80 ring-1 ring-offline/60",
        )}
      >
        <span className="sr-only">{mine ? "You: " : "Assistant: "}</span>
        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.text}</p>
      </div>

      {!mine && (message.cards.length > 0 || message.cardIssues.length > 0) && renderCards?.(message.cards, message)}

      {sending && (
        <span className="flex items-center gap-1 px-1 text-[0.6875rem] text-ink-muted">
          <LoaderCircle className="size-3 animate-spin" aria-hidden /> Sending…
        </span>
      )}

      {failed && id && (
        <ErrorBanner error={error ?? { kind: "unknown", message: "This message was not sent.", retryable: true, toastShown: false }} className="max-w-[88%]">
          <span className="sr-only">This message was not sent. </span>
          {error?.kind === "closed" || error?.kind === "not_found" ? (
            <BannerAction onClick={() => onMoveToNewChat(id)}>Send in a new chat</BannerAction>
          ) : (error?.retryable ?? true) ? (
            <BannerAction onClick={() => onRetry(id)} disabled={waitSec > 0}>
              {waitSec > 0 ? `Retry in ${waitSec}s` : "Retry"}
            </BannerAction>
          ) : null}
          <BannerAction onClick={() => onDiscard(id)}>Discard</BannerAction>
        </ErrorBanner>
      )}
    </li>
  );
}
