import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Textarea } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees, getWallet } from "../../wallet/services/wallet.service";
import { istDate, istDateTime, istTime } from "../constants/format";
import { BOOKING_STATUS_LABEL, PAYMENT_STATUS_LABEL, cancelBooking, getBookings, isCancellationOpen, payBooking, type Booking } from "../services/booking.service";

const MIN_REASON = 3;

/** Every booking the driver has made, newest first. Pending and confirmed bookings can be cancelled before they start. */
export function MyBookings() {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toCancel, setToCancel] = useState<Booking | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  /** The wallet balance, loaded when a booking is waiting for payment. The booking being paid right now. */
  const [balancePaise, setBalancePaise] = useState<number | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  /** Loads the bookings when the tab opens. The Refresh button picks up a change the station made since then. */
  const refresh = useCallback(() => {
    getBookings()
      .then((list) => {
        setBookings(list);
        setLoadError(null);
      })
      .catch((e) => setLoadError(parseApiError(e).message));
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  /** Bookings waiting for the driver to pay come first, so a payment is never buried under later slots. The rest keep their order. */
  const orderedBookings = bookings ? [...bookings.filter((b) => b.status === "awaiting_payment"), ...bookings.filter((b) => b.status !== "awaiting_payment")] : null;
  const awaitingPayment = bookings?.some((b) => b.status === "awaiting_payment") ?? false;
  useEffect(() => {
    if (!awaitingPayment) return;
    let cancelled = false;
    getWallet()
      .then((w) => !cancelled && setBalancePaise(w.balancePaise))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [awaitingPayment]);

  /** Pays for the energy from the wallet. The session is completed once it goes through. */
  const pay = async (b: Booking) => {
    setPayingId(b.id);
    try {
      const updated = await payBooking(b.id);
      setBookings((list) => list?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
      setBalancePaise((cur) => (cur === null ? cur : cur - (b.energyDuePaise ?? 0)));
      notify.success("Payment received. Your charging session is complete.");
    } catch (e) {
      notify.error(parseApiError(e).message);
      getWallet()
        .then((w) => setBalancePaise(w.balancePaise))
        .catch(() => undefined);
    } finally {
      setPayingId(null);
    }
  };

  /** Free until 3 hours before the slot (and always while the station has not accepted yet). After that the owner must approve. */
  const isFree = (b: Booking) => b.status === "pending" || Date.now() < new Date(b.freeCancelUntil).getTime();

  const runCancel = async () => {
    if (!toCancel) return;
    const late = !isFree(toCancel);
    setBusy(true);
    try {
      const updated = await cancelBooking(toCancel.id, late ? reason.trim() : undefined);
      setBookings((list) => list?.map((b) => (b.id === updated.id ? updated : b)) ?? null);
      notify.success(
        updated.status === "cancelled" ? "Booking cancelled. The money is back in your wallet." : "Cancellation requested. The station will decide, and you are refunded if they approve.",
      );
      setToCancel(null);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const late = toCancel ? !isFree(toCancel) : false;

  return (
    <div className="grid gap-4">
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={refresh} leftIcon={<RefreshCw className="size-4" />}>
          Refresh
        </Button>
      </div>
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {bookings && bookings.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No bookings yet. Open a charging station on the map and choose Book a slot.</p>
        </Card>
      )}

      <ul className="grid gap-3">
        {orderedBookings?.map((b) => {
          const upcoming = new Date(b.startsAt).getTime() > Date.now();
          const open = isCancellationOpen(b);
          const canCancel = upcoming && !b.cancellation && (b.status === "pending" || b.status === "confirmed");
          return (
            <li key={b.id}>
              <Card className="grid gap-3 !p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 grid gap-0.5">
                    <p className="font-mono text-xs text-ink-muted">{b.reference}</p>
                    <p className="truncate font-semibold">{b.stationName}</p>
                    <p className="truncate text-sm text-ink-secondary">
                      {b.carLabel}
                      {b.chargerId && ` · ${b.chargerId}${b.chargerType ? ` (${b.chargerType})` : ""}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs font-semibold">
                    <span className="rounded-full border border-line px-2.5 py-0.5">{BOOKING_STATUS_LABEL[b.status]}</span>
                    <span className="rounded-full border border-line px-2.5 py-0.5">{PAYMENT_STATUS_LABEL[b.paymentStatus]}</span>
                  </div>
                </div>

                <dl className="grid gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-ink-muted">Charging slot</dt>
                    <dd>
                      {istDate(b.startsAt)}, {istTime(b.startsAt)} – {istTime(b.endsAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Booking fee paid</dt>
                    <dd>{formatRupees(b.amountPaise)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Booked on</dt>
                    <dd>{istDate(b.bookedAt)}</dd>
                  </div>
                </dl>

                <p className="text-xs text-ink-muted">
                  {b.consumedKwh !== undefined
                    ? `Energy delivered ${b.consumedKwh} kWh at ${formatRupees(b.tariffPaisePerKwh)}/kWh = ${formatRupees(b.consumedPaise ?? 0)} final charging cost, charged to your wallet after charging.`
                    : `Estimated charging cost ${formatRupees(b.estimatedCostPaise)}: ${b.energyKwh} kWh${b.socCurrent !== undefined && b.socTarget !== undefined ? ` (${b.socCurrent}% to ${b.socTarget}%)` : ""} at ${formatRupees(b.tariffPaisePerKwh)}/kWh. It is charged after charging, on the energy actually delivered.`}
                  {b.refundedPaise > 0 && ` Refunded ${formatRupees(b.refundedPaise)}.`}
                </p>

                {b.status === "awaiting_payment" && (
                  <div className="grid gap-2 rounded-xl border border-line bg-accent-tint p-3 text-sm">
                    <p>
                      <span className="font-semibold">Pay {formatRupees(b.energyDuePaise ?? 0)} to complete your session.</span> {b.consumedKwh} kWh was delivered at{" "}
                      {formatRupees(b.tariffPaisePerKwh)}/kWh.
                    </p>
                    {balancePaise !== null && balancePaise < (b.energyDuePaise ?? 0) && (
                      <p className="text-ink-secondary">
                        Your wallet has {formatRupees(balancePaise)}.{" "}
                        <Link to={APP_ROUTES.USER.WALLET} className="font-semibold underline">
                          Add money
                        </Link>{" "}
                        to pay.
                      </p>
                    )}
                    <div>
                      <Button size="sm" isLoading={payingId === b.id} disabled={payingId !== null || (balancePaise !== null && balancePaise < (b.energyDuePaise ?? 0))} onClick={() => pay(b)}>
                        Pay {formatRupees(b.energyDuePaise ?? 0)} from wallet
                      </Button>
                    </div>
                  </div>
                )}
                {b.status === "pending" && <p className="text-sm text-ink-secondary">Waiting for the station to confirm. Your booking fee is refunded if it is rejected.</p>}
                {(b.status === "rejected" || b.status === "cancelled") && b.statusNote && (
                  <p className="text-sm text-ink-secondary">
                    <span className="font-semibold text-ink">{b.status === "rejected" ? "Rejected:" : "Cancelled:"}</span> {b.statusNote}
                  </p>
                )}
                {b.cancellation && (
                  <div className="rounded-xl border border-line p-3 text-sm text-ink-secondary">
                    <p>
                      <span className="font-semibold text-ink">Your cancellation request:</span> {b.cancellation.reason}
                    </p>
                    {open && <p className="mt-1">Waiting for the station to decide. The booking fee is refunded only if they approve.</p>}
                    {b.cancellation.decision && (
                      <p className="mt-1">
                        <span className="font-semibold text-ink">{b.cancellation.decision === "approved" ? "Approved" : "Not approved"}</span>
                        {b.cancellation.decidedAt && ` on ${istDateTime(b.cancellation.decidedAt)}`}
                        {b.cancellation.auto && " (the station did not answer in time)"}
                        {b.cancellation.decisionNote && `: ${b.cancellation.decisionNote}`}
                      </p>
                    )}
                  </div>
                )}

                {canCancel && (
                  <div className="grid gap-1">
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setReason("");
                          setToCancel(b);
                        }}
                      >
                        {isFree(b) ? "Cancel booking" : "Request cancellation"}
                      </Button>
                    </div>
                    {b.status === "confirmed" && (
                      <p className="text-xs text-ink-muted">
                        {isFree(b)
                          ? `Free cancellation until ${istDateTime(b.freeCancelUntil)}. After that the station must approve.`
                          : "This slot is within 3 hours, so the station must approve and you give a reason."}
                      </p>
                    )}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={toCancel !== null}
        title={late ? "Request a cancellation?" : "Cancel this booking?"}
        description={
          toCancel
            ? late
              ? "This slot starts within 3 hours. The station owner decides. Your booking fee is refunded only if they approve; if they do not, the fee is kept."
              : `${formatRupees(toCancel.amountPaise)} goes back to your wallet.`
            : undefined
        }
        confirmLabel={late ? "Send request" : "Cancel booking"}
        cancelLabel="Keep booking"
        busy={busy}
        confirmDisabled={late && reason.trim().length < MIN_REASON}
        onConfirm={runCancel}
        onCancel={() => setToCancel(null)}
      >
        {late && (
          <div>
            <label htmlFor="cancel-reason" className="mb-1 block text-sm font-semibold">
              Reason for the station owner (required)
            </label>
            <Textarea id="cancel-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
