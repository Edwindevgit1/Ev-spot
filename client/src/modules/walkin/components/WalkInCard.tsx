import { RefreshCw, X, Zap } from "lucide-react";
import { useRef, useState } from "react";
import { ChargingProgress } from "../../charging/components/ChargingProgress";
import { ChargingInfoPanel, DriverPayment } from "../../payment/components/DriverPayment";
import { Button } from "../../../components/ui/button";
import { ChatLink } from "../../chat/components/ChatLink";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { formatRupees } from "../../wallet/services/wallet.service";
import { ACTIVE_STATUSES, type WalkIn } from "../constants/walkIn.types";

interface Props {
  walkIn: WalkIn;
  onPay: (expectedAmountPaise: number) => Promise<void>;
  /** The wallet balance, when it is known, so a short balance is said before paying. */
  balancePaise?: number | null;
  onCancel: () => Promise<void>;
  /** Reads the walk-in again, for a change the station made since it was last read. */
  onRefresh: () => void;
  /** Only for a walk-in that is over: clears the card from the map. */
  onDismiss: () => void;
}

/** What the driver's walk-in looks like right now, and the one thing they can do next. */
export function WalkInCard({ walkIn: w, balancePaise, onPay, onCancel, onRefresh, onDismiss }: Props) {
  const [busy, setBusy] = useState(false);
  const active = ACTIVE_STATUSES.includes(w.status);
  const locked = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      locked.current = false;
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

      <p className="text-sm">{(STATUS_TEXT[w.status] ?? (() => ""))(w)}</p>

      {w.status === "charging" && <ChargingProgress kind="walk_in" sessionId={w.id} audience="driver" onRecorded={onRefresh} />}

      <ChargingInfoPanel charging={w.charging} />
      <DriverPayment
        sessionStatus={w.status}
        payment={w.payment}
        legacyDuePaise={w.consumedPaise}
        balancePaise={balancePaise ?? null}
        paying={busy}
        locked={busy}
        onPay={(shown) => run(() => onPay(shown))}
      />

      {w.chargerId && w.status !== "awaiting_payment" && (
        <p className="flex items-center gap-2 text-xs text-ink-secondary">
          <Zap className="size-3.5" aria-hidden /> {w.chargerId}
          {w.chargerPowerKw ? ` · ${w.chargerPowerKw} kW` : ""}
        </p>
      )}

      <ChatLink kind="walk_in" sessionId={w.id} status={w.status} label="Message station" />

      {(w.status === "accepted" || w.status === "requested") && (
        <Button variant="outline" size="sm" onClick={() => run(onCancel)} disabled={busy} className={cn("justify-self-start")}>
          Cancel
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
  written_off: (w) => `${w.statusNote ?? "EV Spot support closed this payment."} You were not charged for the energy.`,
};
