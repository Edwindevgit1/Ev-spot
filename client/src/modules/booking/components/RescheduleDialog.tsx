import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { parseApiError } from "../../../utils/apiError";
import { istDate, istTime } from "../../../utils/dates";
import { addDaysIst, BOOKING_WINDOW_DAYS, DAY_MS, FIRST_SLOT_HOUR, HOUR_MS, istMs, LAST_SLOT_HOUR, MIN_LATE_SLOT_MINUTES, todayIst } from "../constants/slots";
import { getTakenStarts, rescheduleBooking, type Booking } from "../services/booking.service";

interface Props {
  booking: Booking;
  onClose: () => void;
  onRescheduled: (booking: Booking) => void;
}

const slotLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** Moves a booking to another slot nobody else has, on the same charger. It can be done once. */
export function RescheduleDialog({ booking, onClose, onRescheduled }: Props) {
  const [date, setDate] = useState(todayIst());
  const [startsAt, setStartsAt] = useState<number | null>(null);
  /** Start times (ms) already booked on the chosen day. Null while loading. */
  const [taken, setTaken] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  const { stationId, chargerIndex } = booking;

  const loadTaken = useCallback(async () => {
    const from = istMs(date, 0);
    const { starts } = await getTakenStarts(stationId, chargerIndex!, new Date(from).toISOString(), new Date(from + DAY_MS).toISOString());
    return new Set(starts.map((s) => Date.parse(s)));
  }, [date, stationId, chargerIndex]);

  useEffect(() => {
    let cancelled = false;
    loadTaken()
      .then((t) => !cancelled && setTaken(t))
      .catch((e) => !cancelled && notify.error(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [loadTaken]);

  const now = Date.now();
  const free = Array.from({ length: LAST_SLOT_HOUR - FIRST_SLOT_HOUR + 1 }, (_, i) => FIRST_SLOT_HOUR + i)
    .map((hour) => ({ hour, start: istMs(date, hour) }))
    .filter((s) => s.start + HOUR_MS - MIN_LATE_SLOT_MINUTES * 60_000 > now && s.start <= now + BOOKING_WINDOW_DAYS * DAY_MS && !taken?.has(s.start));

  const submit = async () => {
    if (startsAt === null) return;
    setBusy(true);
    try {
      const updated = await rescheduleBooking(booking.id, new Date(startsAt).toISOString());
      notify.success("Booking moved to the new slot. The station has been told.");
      onRescheduled(updated);
    } catch (e) {
      notify.error(parseApiError(e).message);
      // Someone may have taken the slot meanwhile.
      setStartsAt(null);
      loadTaken().then(setTaken, () => undefined);
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open
      title="Reschedule this booking"
      description={`Now ${istDate(booking.startsAt)} at ${istTime(booking.startsAt)}. You can reschedule only once, and only at least 2 hours before the slot.`}
      confirmLabel="Move booking"
      cancelLabel="Keep booking"
      busy={busy}
      confirmDisabled={startsAt === null}
      onConfirm={submit}
      onCancel={onClose}
    >
      <div className="grid gap-3">
        <label className="grid gap-1 text-sm font-semibold">
          New day
          <Input
            type="date"
            min={todayIst()}
            max={addDaysIst(todayIst(), BOOKING_WINDOW_DAYS)}
            value={date}
            onChange={(e) => {
              if (!e.target.value) return;
              setDate(e.target.value);
              setStartsAt(null);
              setTaken(null);
            }}
          />
        </label>
        {taken === null ? (
          <p role="status" className="text-sm text-ink-secondary">
            Loading free slots…
          </p>
        ) : free.length === 0 ? (
          <p className="text-sm text-ink-secondary">No free slot on this day. Pick another.</p>
        ) : (
          <div role="group" aria-label="Free slots" className="grid grid-cols-4 gap-2">
            {free.map((s) => (
              <button
                key={s.hour}
                type="button"
                aria-pressed={startsAt === s.start}
                disabled={s.start === Date.parse(booking.startsAt)}
                onClick={() => setStartsAt(s.start)}
                className={cn(
                  "focus-ring h-9 rounded-full border text-sm font-semibold disabled:opacity-40",
                  startsAt === s.start ? "border-transparent bg-[var(--sage)] text-[var(--forest)]" : "border-line hover:bg-surface-hover",
                )}
              >
                {slotLabel(s.hour)}
              </button>
            ))}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
