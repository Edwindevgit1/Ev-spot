import { LoaderCircle, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { cn } from "../../../lib/utils";
import { MAX_MESSAGE_CHARS } from "../services/agent.service";

/** The counter appears once the message is this long, so it is not noise for ordinary messages. */
const COUNTER_FROM = 800;
const MAX_HEIGHT_PX = 120;

interface Props {
  /** From useAgent: whether a new message may be started now. */
  canSend: boolean;
  /** A message is on its way (the typing indicator shows it; here the send button shows it). */
  sending: boolean;
  /** Why sending is off, in words, when it is. */
  hint?: string | null;
  onSend: (text: string) => void;
  /** Focus the field when this turns true (the panel opening). */
  focusWhen?: boolean;
  className?: string;
}

/**
 * The message box. It validates the length only to disable Send (the API takes 1 to 1000 characters after trimming) and
 * never makes ids or requests: it hands the text to onSend. The text is cleared only when onSend was called, and a message
 * that then fails lives on as a failed message in the list, so nothing the driver typed is lost.
 */
export function Composer({ canSend, sending, hint, onSend, focusWhen, className }: Props) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const length = text.trim().length;
  const tooLong = length > MAX_MESSAGE_CHARS;
  const canSubmit = canSend && !sending && length > 0 && !tooLong;

  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  };
  useEffect(fit, [text]);

  // On a phone, focusing opens the keyboard over the sheet: only focus where there is a real pointer.
  useEffect(() => {
    if (focusWhen && window.matchMedia?.("(pointer: fine)").matches) ref.current?.focus();
  }, [focusWhen]);

  const submit = () => {
    if (!canSubmit) return;
    onSend(text);
    setText("");
  };
  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter is a new line; Enter that confirms an input-method composition (e.g. Hindi, Japanese) is left alone.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <form onSubmit={onFormSubmit} className={cn("grid gap-1.5", className)}>
      <div className="flex items-end gap-2">
        <label htmlFor="agent-composer" className="sr-only">
          Message the charging assistant
        </label>
        <textarea
          ref={ref}
          id="agent-composer"
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Ask about chargers for your car…"
          aria-invalid={tooLong || undefined}
          aria-describedby="agent-composer-note"
          className="focus-ring max-h-[7.5rem] min-h-11 min-w-0 flex-1 resize-none rounded-xl border border-line bg-bg px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted"
        />
        <button
          type="submit"
          disabled={!canSubmit}
          aria-label="Send message"
          title="Send message"
          className="focus-ring grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <SendHorizontal className="size-4" aria-hidden />}
        </button>
      </div>
      <p id="agent-composer-note" className="flex min-h-4 items-center justify-between gap-2 px-1 text-[0.6875rem] text-ink-muted">
        <span className={cn("min-w-0", tooLong && "text-offline")}>{tooLong ? `Keep it under ${MAX_MESSAGE_CHARS} characters.` : (hint ?? "")}</span>
        {length >= COUNTER_FROM && (
          <span className={cn("shrink-0 tabular-nums", tooLong && "font-semibold text-offline")}>
            {length}/{MAX_MESSAGE_CHARS}
          </span>
        )}
      </p>
    </form>
  );
}
