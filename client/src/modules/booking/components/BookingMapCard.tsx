import { RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { formatRupees } from "../../wallet/services/wallet.service";
import { istDate, istTime } from "../constants/format";
import { BOOKING_STATUS_LABEL, type Booking } from "../services/booking.service";

interface Props {
  booking: Booking;
  /** Pays the energy from the wallet. */
  onPay: () => Promise<void>;
  /** Reads the booking again, for a change the station made since it was last read. */
  onRefresh: () => void;
  /** Only for a booking that is over: clears the card from the map. */
  onDismiss: () => void;
  /** The wallet balance, when it is known, so a short balance is said before paying. */
  balancePaise: number | null;
}

/** What the driver's booking looks like right now, and the one thing they can do next. Same layout as the walk-in card. */
export function BookingMapCard({ booking: b, onPay, onRefresh, onDismiss, balancePaise }: Props) {
  const [busy, setBusy] = useState(false);
  const live = b.status === "pending" || b.status === "confirmed" || b.status === "ongoing" || b.status === "awaiting_payment";
  const due = b.energyDuePaise ?? 0;
  const short = balancePaise !== null && balancePaise < due;

  const pay = async () => {
    setBusy(true);
    try {
      await onPay();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="pointer-events-auto grid w-full max-w-sm gap-3 !p-4 backdrop-blur" aria-label={`Booking at ${b.stationName}`} aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Your booking · {BOOKING_STATUS_LABEL[b.status]}</p>
          <h2 className="truncate text-lg font-semibold">{b.stationName}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onRefresh} aria-label="Refresh booking" className="focus-ring grid size-9 place-items-center rounded-full hover:bg-surface-hover">
            <RefreshCw className="size-4" />
          </button>
          {!live && (
            <button type="button" onClick={onDismiss} aria-label="Close" className="focus-ring grid size-9 place-items-center rounded-full hover:bg-surface-hover">
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      <p className="text-sm">{STATUS_TEXT[b.status](b)}</p>

      {b.status === "awaiting_payment" && (
        <div className="rounded-xl border border-line p-3">
          <p className="text-xs text-ink-secondary">
            {b.consumedKwh} kWh delivered at {b.chargerId ?? "the charger"}
          </p>
          <p className="text-2xl font-semibold">{formatRupees(due)}</p>
          {short && (
            <p className="mt-1 text-xs text-ink-secondary">
              Your wallet has {formatRupees(balancePaise ?? 0)}.{" "}
              <Link to={APP_ROUTES.USER.WALLET} className="font-semibold underline">
                Add money
              </Link>{" "}
              to pay.
            </p>
          )}
          <Button variant="primary" size="sm" className="mt-3" isLoading={busy} disabled={short} onClick={pay}>
            Pay {formatRupees(due)} from wallet
          </Button>
        </div>
      )}
    </Card>
  );
}

const STATUS_TEXT: Record<Booking["status"], (b: Booking) => string> = {
  pending: () => "Waiting for the station to confirm your slot. The booking fee is refunded if it is rejected.",
  confirmed: (b) => `Confirmed for ${istDate(b.startsAt)}, ${istTime(b.startsAt)} at ${b.chargerId ?? "the charger"}. Go there and start when you arrive.`,
  ongoing: (b) => `Charging now at ${b.chargerId ?? "the charger"}. The exact cost appears when the station finishes.`,
  awaiting_payment: () => "Charging is finished. Pay the energy from your wallet to complete the session.",
  completed: (b) => `Paid ${formatRupees(b.consumedPaise ?? 0)}. Session complete.`,
  rejected: (b) => `The station rejected this booking${b.statusNote ? `: ${b.statusNote}` : "."}`,
  cancelled: (b) => `Cancelled${b.statusNote ? `: ${b.statusNote}` : "."}`,
};
