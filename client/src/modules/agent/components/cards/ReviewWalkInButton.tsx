import { Footprints } from "lucide-react";
import { useState } from "react";

/**
 * How a station card asks for a walk-in request. Absent where requests can't be made (the card only reads).
 * `propose` resolves to an error message to show, or null once the request was prepared (its card then appears in the chat).
 */
export interface WalkInRequest {
  /** Whether the map has a car selected: a request needs one. */
  carSelected: boolean;
  propose: (stationId: string) => Promise<string | null>;
}

/** "Review walk-in request": prepares a request for the driver to approve in the chat. It sends nothing and charges nothing. */
export function ReviewWalkInButton({ stationId, stationName, request }: { stationId: string; stationName: string; request: WalkInRequest }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = !request.carSelected;
  const go = async () => {
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    try {
      setError(await request.propose(stationId));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-1">
      <button
        type="button"
        onClick={() => void go()}
        disabled={busy || blocked}
        aria-label={`Review a walk-in request for ${stationName}`}
        className="focus-ring inline-flex items-center gap-1 justify-self-start rounded-full border border-line px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-60"
      >
        <Footprints className="size-3" aria-hidden /> {busy ? "Preparing…" : "Review walk-in request"}
      </button>
      {blocked && <p className="text-[0.6875rem] text-ink-muted">Select the car you are charging on the map to ask for a walk-in.</p>}
      {error && (
        <p role="alert" className="text-xs font-medium text-offline">
          {error}
        </p>
      )}
    </div>
  );
}
