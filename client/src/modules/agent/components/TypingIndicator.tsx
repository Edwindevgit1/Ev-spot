import { useEffect, useState } from "react";

/** After this long without an answer the indicator says the assistant is still working (the model can take several seconds). */
export const SLOW_AFTER_MS = 10_000;

/** Shown under the driver's message while the assistant answers. */
export function TypingIndicator() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <div role="status" className="mr-auto flex items-center gap-2 rounded-2xl rounded-bl-md border border-line bg-surface px-3.5 py-2.5 text-sm text-ink-secondary">
      <span className="flex items-center gap-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 rounded-full bg-ink-muted motion-safe:animate-pulse" style={{ animationDelay: `${i * 160}ms` }} />
        ))}
      </span>
      <span>{slow ? "Still working on it…" : "Thinking…"}</span>
    </div>
  );
}
