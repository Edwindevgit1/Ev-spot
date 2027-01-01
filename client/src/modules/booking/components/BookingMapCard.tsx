import { RefreshCw, X } from "lucide-react";
import { useRef, useState } from "react";
import { ChargingProgress } from "../../charging/components/ChargingProgress";
import { ChatLink } from "../../chat/components/ChatLink";
import { ChargingInfoPanel, DriverPayment } from "../../payment/components/DriverPayment";
import { Card } from "../../../components/ui/card";
import { formatRupees } from "../../../utils/money";
import { istDate, istTime } from "../../../utils/dates";
import { BOOKING_STATUS_LABEL, type Booking } from "../services/booking.service";
import { BookingActions } from "./BookingActions";
import { driverNote } from "../../../utils/statusNote";

interface Props {
  booking: Booking;
  /** Pays the energy from the wallet. */
  onPay: (expectedAmountPaise: number) => Promise<void>;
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

  const locked = useRef(false);
  const pay = async (shownPaise: number) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onPay(shownPaise);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  return (
    <Card className="pointer-events-auto grid w-full max-w-sm gap-3 !p-4 backdrop-blur" aria-label={`Booking at ${b.stationName}`} aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Your booking · {BOOKING_STATUS_LABEL[b.status] ?? b.status}</p>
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

      <p className="text-sm">{(STATUS_TEXT[b.status] ?? (() => ""))(b)}</p>

      {b.status === "ongoing" && <ChargingProgress kind="booking" sessionId={b.id} audience="driver" onRecorded={onRefresh} />}

      <ChargingInfoPanel charging={b.charging} />
      <DriverPayment sessionStatus={b.status} payment={b.payment} legacyDuePaise={b.energyDuePaise} balancePaise={balancePaise} paying={busy} locked={busy} onPay={pay} />
      {b.cancellation && !b.cancellation.decision && <p className="text-sm text-ink-secondary">You asked to cancel. The station will decide.</p>}
      <BookingActions booking={b} onChanged={onRefresh} />
      <ChatLink kind="booking" sessionId={b.id} status={b.status} label="Message station" />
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
  cancelled: (b) => (b.statusNote ? driverNote(b.statusNote) : "Cancelled."),
  written_off: (b) => `${b.statusNote ?? "EV Spot support closed this payment."} You were not charged for the energy.`,
};
