import { RefreshCw, X, Zap } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { formatRupees } from "../../wallet/services/wallet.service";
import { ACTIVE_STATUSES, type WalkIn } from "../constants/walkIn.types";

interface Props {
  walkIn: WalkIn;
  onPay: () => Promise<void>;
  onCancel: () => Promise<void>;
  /** Reads the walk-in again, for a change the station made since it was last read. */
  onRefresh: () => void;
  /** Only for a walk-in that is over: clears the card from the map. */
  onDismiss: () => void;
}

/** What the driver's walk-in looks like right now, and the one thing they can do next. */
export function WalkInCard({ walkIn: w, onPay, onCancel, onRefresh, onDismiss }: Props) {
  const [busy, setBusy] = useState(false);
  const active = ACTIVE_STATUSES.includes(w.status);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="pointer-events-auto grid w-full max-w-sm gap-3 !p-4 backdrop-blur" aria-label={`Walk-in at ${w.stationName}`} aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Charging without a booking</p>
          <h2 className="truncate text-lg font-semibold">{w.stationName}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onRefresh} aria-label="Refresh walk-in" className="focus-ring grid size-9 place-items-center rounded-full hover:bg-surface-hover">
            <RefreshCw className="size-4" />
          </button>
          {!active && (
            <button type="button" onClick={onDismiss} aria-label="Close" className="focus-ring grid size-9 place-items-center rounded-full hover:bg-surface-hover">
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      <p className="text-sm">{STATUS_TEXT[w.status](w)}</p>

      {w.status === "awaiting_payment" && w.consumedPaise !== undefined && (
        <div className="rounded-xl border border-line p-3">
          <p className="text-xs text-ink-secondary">
            {w.consumedKwh} kWh delivered at {w.chargerId}
          </p>
          <p className="text-2xl font-semibold">{formatRupees(w.consumedPaise)}</p>
        </div>
      )}

      {w.chargerId && w.status !== "awaiting_payment" && (
        <p className="flex items-center gap-2 text-xs text-ink-secondary">
          <Zap className="size-3.5" aria-hidden /> {w.chargerId}
          {w.chargerPowerKw ? ` · ${w.chargerPowerKw} kW` : ""}
        </p>
      )}

      {(w.status === "accepted" || w.status === "requested") && (
        <Button variant="outline" size="sm" onClick={() => run(onCancel)} disabled={busy} className={cn("justify-self-start")}>
          Cancel
        </Button>
      )}
      {w.status === "awaiting_payment" && (
        <Button variant="primary" size="sm" onClick={() => run(onPay)} isLoading={busy} className="justify-self-start">
          Pay {w.consumedPaise !== undefined ? formatRupees(w.consumedPaise) : ""}
        </Button>
      )}
    </Card>
  );
}

const STATUS_TEXT: Record<WalkIn["status"], (w: WalkIn) => string> = {
  requested: () => "Waiting for the station to check a charger.",
  accepted: (w) => `Charger ${w.chargerId ?? ""} is reserved for you. Charging starts once the station sets your battery levels.`,
  charging: (w) => `Charging at ${w.chargerId ?? "the charger"}. The exact cost appears when the station finishes.`,
  awaiting_payment: () => "Charging is finished. Pay the exact cost from your wallet to complete the session.",
  completed: (w) => `Paid ${w.consumedPaise !== undefined ? formatRupees(w.consumedPaise) : ""}. Session complete.`,
  rejected: (w) => `The station has no charger for you right now${w.statusNote ? `: ${w.statusNote}` : "."}`,
  cancelled: (w) => (w.statusNote?.startsWith("Cancelled by the station") ? `${w.statusNote}. Nothing was charged.` : "Cancelled. Nothing was charged."),
};
