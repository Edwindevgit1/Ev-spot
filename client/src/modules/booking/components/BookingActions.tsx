import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { istDateTime } from "../../../utils/dates";
import { formatRupees } from "../../../utils/money";
import { cancelBooking, type Booking } from "../services/booking.service";
import { RescheduleDialog } from "./RescheduleDialog";

interface Props {
  booking: Booking;
  /** Called with the booking as it is after a cancellation or a new slot. */
  onChanged: (booking: Booking) => void;
}

/**
 * What a driver can still do with a booking.
 * - Not confirmed yet: cancel it (refunded only at least 2 hours before the slot), and reschedule it.
 * - Confirmed: reschedule it. Only the station can cancel.
 * The dialogs are drawn on the page body, so a card with a blur or a transform cannot trap them.
 */
export function BookingActions({ booking: b, onChanged }: Props) {
  const [dialog, setDialog] = useState<"cancel" | "reschedule" | null>(null);
  const [busy, setBusy] = useState(false);

  const live = b.status === "pending" || b.status === "confirmed";
  const started = new Date(b.startsAt).getTime() <= Date.now();
  // A slot booked while it was already running can still be cancelled until the station answers or it ends.
  const canCancel = b.status === "pending" && Date.now() < new Date(b.cancellableUntil ?? b.startsAt).getTime();
  if (!live || b.cancellation || (started && !canCancel)) return null;

  const free = Date.now() <= new Date(b.freeCancelUntil).getTime();
  const inTime = !!b.rescheduleUntil && Date.now() <= new Date(b.rescheduleUntil).getTime();

  const runCancel = async () => {
    setBusy(true);
    try {
      const updated = await cancelBooking(b.id);
      notify.success(updated.refundedPaise > 0 ? "Booking cancelled. The money is back in your wallet." : "Booking cancelled. The booking fee is not refunded.");
      setDialog(null);
      onChanged(updated);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-2">
        {b.chargerIndex !== undefined && !b.rescheduledFrom && inTime && (
          <Button variant="outline" size="sm" onClick={() => setDialog("reschedule")}>
            Reschedule
          </Button>
        )}
        {canCancel && (
          <Button variant="outline" size="sm" onClick={() => setDialog("cancel")}>
            Cancel booking
          </Button>
        )}
      </div>
      {b.rescheduleUntil && !started && (
        <p className="text-xs text-ink-muted">
          {b.rescheduledFrom
            ? "A booking can be rescheduled only once."
            : inTime
              ? `You can reschedule once, until ${istDateTime(b.rescheduleUntil)}.`
              : "Rescheduling is only possible at least 2 hours before the slot starts."}
        </p>
      )}
      <p className="text-xs text-ink-muted">
        {b.status === "confirmed"
          ? "The station has confirmed this booking, so only the station can cancel it. Message the station to ask."
          : free
            ? `Cancel by ${istDateTime(b.freeCancelUntil)} for a refund.`
            : "This slot is less than 2 hours away, so cancelling now gives no refund."}
      </p>

      {createPortal(
        <>
          {dialog === "reschedule" && (
            <RescheduleDialog
              booking={b}
              onClose={() => setDialog(null)}
              onRescheduled={(updated) => {
                setDialog(null);
                onChanged(updated);
              }}
            />
          )}
          <ConfirmDialog
            open={dialog === "cancel"}
            title={free ? "Cancel this booking?" : "Cancel without a refund?"}
            description={free ? `${formatRupees(b.amountPaise)} goes back to your wallet.` : `This slot is less than 2 hours away. The ${formatRupees(b.amountPaise)} booking fee is not refunded.`}
            confirmLabel="Cancel booking"
            cancelLabel="Keep booking"
            busy={busy}
            onConfirm={runCancel}
            onCancel={() => setDialog(null)}
          />
        </>,
        document.body,
      )}
    </div>
  );
}
