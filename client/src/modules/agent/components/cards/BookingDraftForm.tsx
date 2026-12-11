import { useId, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { DEFAULT_SOC, socProblem } from "./booking";
import { Note } from "./CardShell";

interface Props {
  /** The slot picked, as the slots card wrote it ("4:30 pm – 5:30 pm"). */
  slotLabel: string;
  /** Why a request can't be made now (no car selected), shown instead of enabling the button. */
  blockedReason?: string | null;
  /** Sends the request for review. Resolves to an error message to show, or null when the request was made. */
  onSubmit: (soc: { socCurrent: number; socTarget: number }) => Promise<string | null>;
  onCancel: () => void;
}

/**
 * The battery form for a picked slot: the current level and the level to charge to, both shown and editable. "Review booking"
 * asks the agent service to prepare a request; nothing is booked or paid until the driver approves that request on its card.
 */
export function BookingDraftForm({ slotLabel, blockedReason, onSubmit, onCancel }: Props) {
  const ids = { current: useId(), target: useId(), error: useId() };
  const [current, setCurrent] = useState(String(DEFAULT_SOC.current));
  const [target, setTarget] = useState(String(DEFAULT_SOC.target));
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const problem = socProblem(current, target);
  const error = blockedReason ?? problem ?? serverError;

  // Sent only by the Review booking button itself: Enter in a field (the browser's implicit form submission) sends nothing.
  const submit = async () => {
    if (busy || blockedReason || problem) return;
    setBusy(true);
    setServerError(null);
    const message = await onSubmit({ socCurrent: Number(current), socTarget: Number(target) });
    setBusy(false);
    if (message) setServerError(message);
  };

  const input = "focus-ring w-16 rounded-lg border border-line bg-surface px-2 py-1 text-sm tabular-nums";
  return (
    <form onSubmit={(e) => e.preventDefault()} aria-label={`Booking request for ${slotLabel}`} className="grid gap-2 rounded-xl border border-line bg-bg p-2.5" noValidate>
      <p className="text-xs font-semibold">Request {slotLabel}</p>
      <div className="flex flex-wrap gap-3">
        <label htmlFor={ids.current} className="grid gap-0.5 text-[0.6875rem] text-ink-muted">
          Battery now (%)
          <input
            id={ids.current}
            inputMode="numeric"
            className={input}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            aria-invalid={!!problem}
            aria-describedby={error ? ids.error : undefined}
          />
        </label>
        <label htmlFor={ids.target} className="grid gap-0.5 text-[0.6875rem] text-ink-muted">
          Charge to (%)
          <input
            id={ids.target}
            inputMode="numeric"
            className={input}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            aria-invalid={!!problem}
            aria-describedby={error ? ids.error : undefined}
          />
        </label>
      </div>
      {error && (
        <p id={ids.error} role="alert" className="text-xs font-medium text-offline">
          {error}
        </p>
      )}
      <Note>Check both levels. Next you see the estimate and the booking fee; nothing is booked or paid until you press Approve on that request.</Note>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" isLoading={busy} loadingText="Checking…" disabled={!!blockedReason || !!problem} onClick={() => void submit()}>
          Review booking
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
