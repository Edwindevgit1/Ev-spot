import { Lock, Wallet, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input, Select } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { useFlash } from "../../../lib/useFlash";
import { cn } from "../../../lib/utils";
import { listCars, type Car } from "../../car/services/car.service";
import { formatRupees } from "../../../utils/money";
import { getWallet } from "../../wallet/services/wallet.service";
import { addDaysIst, BOOKING_WINDOW_DAYS, DAY_MS, FIRST_SLOT_HOUR, istMs, LAST_SLOT_HOUR, todayIst, HOUR_MS, MIN_LATE_SLOT_MINUTES } from "../constants/slots";
import { chargerLabel } from "../constants/chargers";
import { createBooking, getQuote, getTakenStarts, type Quote } from "../services/booking.service";
import { parseApiError } from "../../../utils/apiError";

interface Props {
  station: { id: string; name: string; address?: string; connectors?: { type: string; powerKw?: number }[] };
  onClose: () => void;
  onBooked: () => void;
}

const slotLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00 – ${String(hour + 1).padStart(2, "0")}:00`;
const DAY_LABEL: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" };

/**
 * Book one hour of charging at a station. Pick the car, the day and a free one-hour slot. The price is shown
 * before you confirm, and the wallet pays for it.
 */
export function BookingDialog({ station, onClose, onBooked }: Props) {
  const [cars, setCars] = useState<Car[] | null>(null);
  const [balancePaise, setBalancePaise] = useState<number | null>(null);
  const [carId, setCarId] = useState("");
  /** The charger (its place in the station's connector list). Chosen from the ones that fit the car. */
  const [chargerIndex, setChargerIndex] = useState<number | null>(null);
  /** Battery levels as typed, in percent. */
  const [socCurrent, setSocCurrent] = useState("20");
  const [socTarget, setSocTarget] = useState("80");
  const [date, setDate] = useState(todayIst());
  const [hour, setHour] = useState<number | null>(null);
  /** Start times (ms) already booked on the chosen day. */
  const [taken, setTaken] = useState<Set<number>>(new Set());
  /** Those of the taken slots that are this driver's own. */
  const [own, setOwn] = useState<Set<number>>(new Set());
  /** What to say about the booked slot just tapped. */
  const [bookedNotice, showBookedNotice] = useFlash<string>();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const today = todayIst();
  const maxDate = addDaysIst(today, BOOKING_WINDOW_DAYS);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listCars(), getWallet()])
      .then(([list, wallet]) => {
        if (cancelled) return;
        setCars(list);
        setCarId((cur) => cur || list[0]?.id || "");
        setBalancePaise(wallet.balancePaise);
      })
      .catch((e) => !cancelled && notify.error(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  const car = cars?.find((c) => c.id === carId) ?? null;
  /** The station's chargers that fit the chosen car, fastest first. */
  const fitting = useMemo(
    () =>
      (station.connectors ?? [])
        .map((connector, index) => ({ connector, index }))
        .filter((c) => car && c.connector.type === car.connectorType)
        .sort((a, b) => (b.connector.powerKw ?? -1) - (a.connector.powerKw ?? -1) || a.index - b.index),
    [station.connectors, car],
  );
  /** The chosen car's connector is not among this station's chargers, so nothing here can be booked. */
  const noFit = !!car && fitting.length === 0;

  // A new car means a new set of chargers: start from the fastest one that fits.
  useEffect(() => {
    setChargerIndex(fitting[0]?.index ?? null);
  }, [fitting]);

  /** The battery levels, when both are numbers from 0 to 100 with the target above the current level. */
  const current = Number(socCurrent);
  const target = Number(socTarget);
  const socValid = socCurrent.trim() !== "" && socTarget.trim() !== "" && Number.isFinite(current) && Number.isFinite(target) && current >= 0 && target <= 100 && target > current;
  const socError = socCurrent.trim() === "" || socTarget.trim() === "" ? null : socValid ? null : "The desired level must be above the current level, between 0% and 100%.";

  // The estimate comes from the server. It is asked for again, after a short pause, whenever the levels change.
  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!carId || chargerIndex === null || !socValid) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      getQuote(station.id, carId, { current, target }, chargerIndex)
        .then((q) => !cancelled && setQuote(q))
        .catch((e) => !cancelled && setQuoteError(parseApiError(e).message));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [station.id, carId, chargerIndex, socValid, current, target]);

  const loadTaken = async (day: string, index: number) => {
    const from = istMs(day, 0);
    const { starts, ownStarts } = await getTakenStarts(station.id, index, new Date(from).toISOString(), new Date(from + DAY_MS).toISOString());
    setTaken(new Set(starts.map((s) => Date.parse(s))));
    setOwn(new Set((ownStarts ?? []).map((s) => Date.parse(s))));
  };

  useEffect(() => {
    if (chargerIndex === null) return;
    let cancelled = false;
    setHour(null);
    loadTaken(date, chargerIndex).catch(() => !cancelled && setTaken(new Set()));
    return () => {
      cancelled = true;
    };
    // loadTaken reads the station id, which the dependency list covers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, station.id, chargerIndex]);

  const now = Date.now();
  const slots = useMemo(
    () =>
      Array.from({ length: LAST_SLOT_HOUR - FIRST_SLOT_HOUR + 1 }, (_, i) => FIRST_SLOT_HOUR + i).map((h) => {
        const start = istMs(date, h);
        return { hour: h, start, past: start + HOUR_MS - MIN_LATE_SLOT_MINUTES * 60_000 <= now, booked: taken.has(start), tooFar: start > now + BOOKING_WINDOW_DAYS * DAY_MS };
      }),
    [date, taken, now],
  );

  const canPay = !!quote && balancePaise !== null && quote.amountPaise <= balancePaise;

  const confirm = async () => {
    if (hour === null || !car || chargerIndex === null || !socValid) return;
    setBusy(true);
    try {
      await createBooking(station.id, car.id, new Date(istMs(date, hour)).toISOString(), chargerIndex, { current, target });
      notify.success("Slot requested. The station will confirm it, and the booking fee is paid from your wallet.");
      onBooked();
      onClose();
    } catch (e) {
      const message = parseApiError(e).message;
      notify.error(message);
      // Someone else may have taken the slot meanwhile: refresh the grid and clear the choice.
      setHour(null);
      if (chargerIndex !== null) loadTaken(date, chargerIndex).catch(() => undefined);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <Card role="dialog" aria-modal="true" aria-labelledby="booking-title" className="grid max-h-[90dvh] w-full max-w-md gap-5 overflow-y-auto bg-surface">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Book a slot</p>
            <h2 id="booking-title" className="truncate text-lg font-semibold">
              {station.name}
            </h2>
            {station.address && <p className="truncate text-sm text-ink-secondary">{station.address}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close booking" className="focus-ring grid size-9 shrink-0 place-items-center rounded-full hover:bg-surface-hover">
            <X className="size-4" aria-hidden />
          </button>
        </div>

        {cars && cars.length === 0 && (
          <p className="text-sm text-ink-secondary">
            Add your car first, with its charging connector and battery size.{" "}
            <Link to={APP_ROUTES.USER.CARS} className="font-semibold underline">
              Add a car
            </Link>
          </p>
        )}

        {cars && cars.length > 0 && (
          <>
            <div className="grid gap-1.5">
              <label htmlFor="booking-car" className="text-sm font-semibold">
                Car
              </label>
              <Select id="booking-car" value={carId} onChange={(e) => setCarId(e.target.value)} options={cars.map((c) => ({ value: c.id, label: `${c.nickname} · ${c.connectorType}` }))} />
            </div>

            {noFit ? (
              <p role="alert" className="rounded-2xl border border-line p-4 text-sm font-semibold">
                Your car&apos;s {car.connectorType} charger is not available at this station.
              </p>
            ) : (
              <>
                <div className="grid gap-2">
                  <p className="text-sm font-semibold">Charging requirements</p>
                  {car?.batteryKwh !== undefined && (
                    <p className="text-xs text-ink-muted">
                      {car.nickname} · {car.batteryKwh} kWh battery
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <label htmlFor="booking-soc-current" className="text-xs text-ink-muted">
                        Current battery level (%)
                      </label>
                      <Input
                        id="booking-soc-current"
                        inputMode="numeric"
                        value={socCurrent}
                        onChange={(e) => setSocCurrent(e.target.value.replace(/[^0-9.]/g, ""))}
                        placeholder="30"
                        error={socError ?? undefined}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <label htmlFor="booking-soc-target" className="text-xs text-ink-muted">
                        Desired battery level (%)
                      </label>
                      <Input
                        id="booking-soc-target"
                        inputMode="numeric"
                        value={socTarget}
                        onChange={(e) => setSocTarget(e.target.value.replace(/[^0-9.]/g, ""))}
                        placeholder="80"
                        error={socError ?? undefined}
                      />
                    </div>
                  </div>
                  {socError && (
                    <p role="alert" className="text-xs text-ink-secondary">
                      {socError}
                    </p>
                  )}
                </div>

                <div className="grid gap-1.5">
                  <label htmlFor="booking-charger" className="text-sm font-semibold">
                    Charger
                  </label>
                  <Select
                    id="booking-charger"
                    value={chargerIndex === null ? "" : String(chargerIndex)}
                    onChange={(e) => setChargerIndex(Number(e.target.value))}
                    options={fitting.map((c) => ({ value: String(c.index), label: chargerLabel(c.index, c.connector) }))}
                  />
                </div>

                <div className="grid gap-1.5">
                  <label htmlFor="booking-date" className="text-sm font-semibold">
                    Day
                  </label>
                  <Input id="booking-date" type="date" value={date} min={today} max={maxDate} onChange={(e) => e.target.value && setDate(e.target.value)} />
                </div>

                <div className="grid gap-2">
                  <p className="text-sm font-semibold">Time (one hour)</p>
                  {/* Above the grid, so it is seen without scrolling past every time. */}
                  {bookedNotice && (
                    <p role="status" className="text-xs font-semibold text-offline">
                      {bookedNotice}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Charging slot">
                    {slots.map((s) => {
                      // A booked slot stays tappable, to say why it cannot be picked.
                      const booked = s.booked && s.start + HOUR_MS > now && !s.tooFar;
                      const disabled = (s.past && !booked) || s.tooFar;
                      return (
                        <button
                          key={s.hour}
                          type="button"
                          role="radio"
                          aria-checked={hour === s.hour}
                          disabled={disabled}
                          onClick={() => {
                            setHour(booked ? null : s.hour);
                            showBookedNotice(booked ? (own.has(s.start) ? "You have already booked this slot." : "This slot is already booked by another user.") : null);
                          }}
                          aria-label={booked ? `${slotLabel(s.hour)}, booked` : undefined}
                          className={cn(
                            "inline-flex h-10 items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold transition-colors",
                            hour === s.hour ? "border-transparent bg-[var(--sage)] text-[var(--forest)]" : "border-line hover:bg-surface-hover",
                            booked && "border-dashed text-ink-muted",
                            disabled && "cursor-not-allowed opacity-40 line-through",
                          )}
                        >
                          {booked && <Lock className="size-3" aria-hidden />}
                          {slotLabel(s.hour)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-ink-muted">
                    Times are India time (IST). A lock marks a booked slot. Crossed-out slots have passed. A slot already running can be booked for the time left in it.
                  </p>
                </div>

                <div className="grid gap-2 rounded-2xl border border-line p-4 text-sm">
                  {quoteError && (
                    <p role="alert" className="text-ink-secondary">
                      {quoteError}
                    </p>
                  )}
                  {!quote && !quoteError && <p className="text-ink-secondary">{socValid ? "Working out the estimate…" : "Enter your battery levels to see the estimate."}</p>}
                  {quote && (
                    <>
                      <p className="eyebrow">Estimated charging cost</p>
                      <div className="flex justify-between">
                        <span className="text-ink-secondary">Battery</span>
                        <span>
                          {quote.socCurrent}% → {quote.socTarget}% of {quote.batteryKwh} kWh
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-ink-secondary">Estimated energy required</span>
                        <span>{quote.energyKwh} kWh</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-ink-secondary">Station tariff</span>
                        <span>{formatRupees(quote.tariffPaisePerKwh)}/kWh</span>
                      </div>
                      <div className="flex justify-between border-t border-line pt-2 font-semibold">
                        <span>Estimated charging cost</span>
                        <span>{formatRupees(quote.estimatedCostPaise)}</span>
                      </div>
                      <p className="text-xs text-ink-muted">
                        Illustrative calculation before charging losses. You pay the final charging cost after charging, on the energy the station actually delivers.
                      </p>
                      {quote.estimatedMinutes !== undefined && quote.estimatedMinutes > 60 && (
                        <p className="text-xs text-ink-secondary">
                          At this charger that takes about {quote.estimatedMinutes} minutes, and your slot is 60 minutes. Pick a faster charger, or a lower target level, to finish in time.
                        </p>
                      )}
                      <div className="flex justify-between border-t border-line pt-2 font-semibold">
                        <span>Pay now: booking fee (1 hour)</span>
                        <span>{formatRupees(quote.amountPaise)}</span>
                      </div>
                      <p className="text-xs text-ink-muted">
                        The booking fee is refunded if the station rejects the booking, or if you cancel at least 2 hours before the slot and before the station confirms it. Cancel later than that and
                        it is not refunded. Once confirmed, only the station can cancel. You can reschedule once, at least 2 hours before the slot. You can reschedule once, at least 2 hours before the
                        slot.
                      </p>
                    </>
                  )}
                  <div className="flex items-center justify-between gap-3 pt-1 text-ink-secondary">
                    <span className="inline-flex items-center gap-2">
                      <Wallet className="size-4" aria-hidden /> Wallet
                    </span>
                    <span>{balancePaise === null ? "…" : formatRupees(balancePaise)}</span>
                  </div>
                  {quote && balancePaise !== null && !canPay && (
                    <p className="text-sm text-ink-secondary">
                      Not enough money for this slot.{" "}
                      <Link to={APP_ROUTES.USER.WALLET} className="font-semibold underline">
                        Add money
                      </Link>{" "}
                      and come back.
                    </p>
                  )}
                </div>

                <Button disabled={hour === null || !quote || !canPay || busy} onClick={() => setConfirming(true)}>
                  {hour === null ? "Pick a time" : `Request ${slotLabel(hour)}`}
                </Button>
              </>
            )}
          </>
        )}
      </Card>

      <ConfirmDialog
        open={confirming}
        title="Request this slot?"
        description={
          quote && hour !== null
            ? `The ${formatRupees(quote.amountPaise)} booking fee will be taken from your wallet for ${slotLabel(hour)} on ${new Date(istMs(date, hour)).toLocaleDateString("en-IN", DAY_LABEL)}. The station confirms the booking, and the fee is refunded if it is rejected. The charging cost (about ${formatRupees(quote.estimatedCostPaise)}) is charged after charging, on the energy actually delivered.`
            : undefined
        }
        confirmLabel="Pay and request"
        cancelLabel="Not now"
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
