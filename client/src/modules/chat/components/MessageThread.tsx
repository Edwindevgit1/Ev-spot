import { Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/form";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { cn } from "../../../lib/utils";
import { notifyError, parseApiError } from "../../../utils/apiError";
import { istDateTime } from "../../../utils/dates";
import { announceChatRead } from "../utils/chatEvents";
import type { ChatMessage, ConversationPage } from "../types/chat.types";
import { useChatStream } from "../hooks/useChatStream";
import { getConversation, markConversationRead, sendMessage } from "../services/chat.service";

const MAX_LENGTH = 1000;

/** Without repeats, oldest first. The ids are MongoDB's, which sort by the time they were made. */
const merge = (a: ChatMessage[], b: ChatMessage[]) => [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.id.localeCompare(y.id));

const newMessageId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** One conversation: its messages, kept up to date, and the box to write in. */
export function MessageThread({ id, onChange }: { id: string; onChange: () => void }) {
  const userId = useAppSelector((s) => s.auth.user?.id);
  const [page, setPage] = useState<ConversationPage | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  /** Kept until the message is stored, so sending it again after a failure cannot store it twice. */
  const pending = useRef<{ text: string; id: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  const markRead = useCallback(() => {
    markConversationRead(id)
      .then(() => {
        announceChatRead();
        changed.current();
      })
      .catch(() => undefined);
  }, [id]);

  const load = useCallback(
    () =>
      getConversation(id).then(
        (next) => {
          setPage(next);
          setMessages((now) => merge(now, next.messages));
          setHasMore((more) => more || next.hasMore);
          setError(null);
          markRead();
        },
        (e: unknown) => setError(parseApiError(e).message),
      ),
    [id, markRead],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useChatStream({
    onReady: () => void load(),
    onMessage: (message) => {
      if (message.conversationId !== id) return changed.current();
      setMessages((now) => merge(now, [message]));
      if (message.senderId !== userId) markRead();
      else changed.current();
    },
  });

  const newest = messages.at(-1)?.id;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [newest]);

  const older = () =>
    getConversation(id, messages[0]?.id)
      .then((next) => {
        setMessages((now) => merge(next.messages, now));
        setHasMore(next.hasMore);
      })
      .catch(notifyError);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    if (pending.current?.text !== body) pending.current = { text: body, id: newMessageId() };
    setSending(true);
    try {
      const sent = await sendMessage(id, body, pending.current.id);
      pending.current = null;
      setText("");
      setMessages((now) => merge(now, [sent]));
      changed.current();
    } catch (err) {
      // The booking ended while this was being written.
      if (notifyError(err).code === "CHAT_CLOSED") setPage((p) => p && { ...p, open: false });
    } finally {
      setSending(false);
    }
  };

  /** Enter sends; Shift+Enter makes a new line. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void submit();
  };

  if (!page) {
    return (
      <p className="text-sm text-ink-secondary" role={error ? "alert" : "status"}>
        {error ?? "Loading messages…"}
      </p>
    );
  }
  const { conversation, open } = page;
  return (
    <section className="grid gap-3" aria-label={`Conversation with ${conversation.title}`}>
      <header>
        <h2 className="text-lg font-semibold">{conversation.title}</h2>
        <p className="text-xs text-ink-muted">
          {conversation.kind === "booking" ? "Booking" : "Walk-in"} at {conversation.stationName}
        </p>
      </header>

      <div className="grid max-h-[55vh] content-start gap-2 overflow-y-auto rounded-xl border border-line p-3">
        {hasMore && (
          <Button variant="ghost" size="sm" onClick={older} className="justify-self-center">
            Show earlier messages
          </Button>
        )}
        {messages.length === 0 && <p className="text-sm text-ink-secondary">No messages yet. Say hello.</p>}
        <ol className="grid gap-2" aria-live="polite" aria-label="Messages">
          {messages.map((m) => {
            const mine = m.senderId === userId;
            return (
              <li
                key={m.id}
                className={cn("grid max-w-[85%] gap-0.5 rounded-2xl px-3 py-2", mine ? "justify-self-end bg-[var(--primary)] text-[var(--on-primary)]" : "justify-self-start border border-line")}
              >
                <span className="sr-only">{mine ? "You" : conversation.title}: </span>
                <p className="whitespace-pre-wrap break-words text-sm">{m.text}</p>
                <time dateTime={m.createdAt} className="text-[10px] opacity-70">
                  {istDateTime(m.createdAt)}
                </time>
              </li>
            );
          })}
        </ol>
        <div ref={end} />
      </div>

      {open === false ? (
        <p className="text-sm text-ink-secondary">This {conversation.kind === "booking" ? "booking" : "walk-in"} is over. You can read the messages, but no more can be sent.</p>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <Textarea aria-label="Message" placeholder="Write a message" maxLength={MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} className="min-h-[64px]" />
          <Button type="submit" size="sm" isLoading={sending} disabled={!text.trim()} leftIcon={<Send className="size-4" />} className="justify-self-end">
            Send
          </Button>
        </form>
      )}
    </section>
  );
}
