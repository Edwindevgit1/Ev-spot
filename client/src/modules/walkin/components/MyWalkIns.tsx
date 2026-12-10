import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees, getWallet } from "../../wallet/services/wallet.service";
import { istDate, istDateTime, istTime } from "../../booking/constants/format";
import { WALK_IN_STATUS_LABEL, type WalkIn, type WalkInStatus } from "../constants/walkIn.types";
import { cancelWalkIn, listWalkIns, payWalkIn } from "../services/walkIn.service";

/** Same reference the owner sees, e.g. WLK-1A2B3C4D. */
const referenceOf = (id: string) => `WLK-${id.slice(-8).toUpperCase()}`;

/** What the driver has paid so far, in words, like the payment status on a booking. */
const PAYMENT_TEXT: Record<WalkInStatus, string> = {
  requested: "Not paid yet",
  accepted: "Not paid yet",
  charging: "Not paid yet",
  awaiting_payment: "Payment due",
  completed: "Paid",
  rejected: "Nothing charged",
  cancelled: "Nothing charged",
};

/** Every walk-in the driver has made, newest first. The same layout and payment details as their bookings. */
export function MyWalkIns() {
  const [walkIns, setWalkIns] = useState<WalkIn[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toCancel, setToCancel] = useState<WalkIn | null>(null);
  const [busy, setBusy] = useState(false);
  /** The wallet balance, loaded when a walk-in is waiting for payment. The walk-in being paid right now. */
  const [balancePaise, setBalancePaise] = useState<number | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  /** Loads the list when the tab opens. The Refresh button picks up a change the station made since then. */
  const refresh = useCallback(() => {
    listWalkIns()
      .then((list) => {
        setWalkIns(list);
        setLoadError(null);
      })
      .catch((e) => setLoadError(parseApiError(e).message));
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const awaitingPayment = walkIns?.some((w) => w.status === "awaiting_payment") ?? false;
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

  /** Pays the exact cost from the wallet. The session is completed once it goes through. */
  const pay = async (w: WalkIn) => {
    setPayingId(w.id);
    try {
      const updated = await payWalkIn(w.id);
      setWalkIns((list) => list?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
      setBalancePaise((cur) => (cur === null ? cur : cur - (w.consumedPaise ?? 0)));
      notify.success("Payment received. Your charging session is complete.");
    } catch (e) {
      notify.error(parseApiError(e).message);
      getWallet()
        .then((wal) => setBalancePaise(wal.balancePaise))
        .catch(() => undefined);
    } finally {
      setPayingId(null);
    }
  };

  const runCancel = async () => {
    if (!toCancel) return;
    setBusy(true);
    try {
      const updated = await cancelWalkIn(toCancel.id);
      setWalkIns((list) => list?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
      notify.success("Walk-in cancelled. Nothing was charged.");
      setToCancel(null);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <div>
        <p className="eyebrow">Walk-ins</p>
        <p className="text-sm text-ink-secondary">Charging you asked for at a station without a booking.</p>
      </div>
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
      {walkIns && walkIns.length === 0 && (
        <Card>
          <p className="text-sm text-ink-secondary">No walk-ins yet. Open a charging station on the map and choose Walk here.</p>
        </Card>
      )}

      <ul className="grid gap-3">
        {walkIns?.map((w) => {
          const cancellable = w.status === "requested" || w.status === "accepted";
          const energyCost = w.energyKwh !== undefined ? Math.round(w.energyKwh * w.tariffPaisePerKwh) : undefined;
          return (
            <li key={w.id}>
              <Card className="grid gap-3 !p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 grid gap-0.5">
                    <p className="font-mono text-xs text-ink-muted">{referenceOf(w.id)}</p>
                    <p className="truncate font-semibold">{w.stationName}</p>
                    <p className="truncate text-sm text-ink-secondary">
                      {w.carLabel}
                      {w.chargerId && ` · ${w.chargerId}${w.chargerConnector ? ` (${w.chargerConnector}${w.chargerPowerKw ? ` · ${w.chargerPowerKw} kW` : ""})` : ""}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs font-semibold">
                    <span className="rounded-full border border-line px-2.5 py-0.5">{WALK_IN_STATUS_LABEL[w.status]}</span>
                    <span className="rounded-full border border-line px-2.5 py-0.5">{PAYMENT_TEXT[w.status]}</span>
                  </div>
                </div>

                <dl className="grid gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-ink-muted">Asked on</dt>
                    <dd>
                      {istDate(w.requestedAt)}, {istTime(w.requestedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Battery</dt>
                    <dd>{w.socCurrent !== undefined && w.socTarget !== undefined ? `${w.socCurrent}% to ${w.socTarget}%` : "Set by the station when charging starts"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Amount paid</dt>
                    <dd>{w.status === "completed" && w.consumedPaise !== undefined ? formatRupees(w.consumedPaise) : "Nothing yet"}</dd>
                  </div>
                </dl>

                <p className="text-xs text-ink-muted">
                  {w.consumedKwh !== undefined
                    ? `Energy delivered ${w.consumedKwh} kWh at ${formatRupees(w.tariffPaisePerKwh)}/kWh = ${formatRupees(w.consumedPaise ?? 0)} final charging cost, charged to your wallet after charging.`
                    : energyCost !== undefined
                      ? `Estimated charging cost ${formatRupees(energyCost)}: ${w.energyKwh} kWh at ${formatRupees(w.tariffPaisePerKwh)}/kWh. It is charged after charging, on the energy actually delivered.`
                      : `The charging cost is worked out after charging, on the energy actually delivered, at ${formatRupees(w.tariffPaisePerKwh)}/kWh. Nothing is charged until then.`}
                </p>

                {w.status === "requested" && <p className="text-sm text-ink-secondary">Waiting for the station to check a charger. Nothing is paid until charging is finished.</p>}
                {w.status === "accepted" && <p className="text-sm text-ink-secondary">Your charger {w.chargerId} is reserved. The station starts charging once it has your battery levels.</p>}
                {w.status === "charging" && (
                  <p className="text-sm text-ink-secondary">
                    Charging at {w.chargerId}
                    {w.startedAt ? ` since ${istTime(w.startedAt)}` : ""}. The exact cost appears when the station finishes.
                  </p>
                )}

                {w.status === "awaiting_payment" && (
                  <div className="grid gap-2 rounded-xl border border-line bg-accent-tint p-3 text-sm">
                    <p>
                      <span className="font-semibold">Pay {formatRupees(w.consumedPaise ?? 0)} to complete your session.</span> {w.consumedKwh} kWh was delivered at {formatRupees(w.tariffPaisePerKwh)}
                      /kWh.
                    </p>
                    {balancePaise !== null && balancePaise < (w.consumedPaise ?? 0) && (
                      <p className="text-ink-secondary">
                        Your wallet has {formatRupees(balancePaise)}.{" "}
                        <Link to={APP_ROUTES.USER.WALLET} className="font-semibold underline">
                          Add money
                        </Link>{" "}
                        to pay.
                      </p>
                    )}
                    <div>
                      <Button size="sm" isLoading={payingId === w.id} disabled={payingId !== null || (balancePaise !== null && balancePaise < (w.consumedPaise ?? 0))} onClick={() => pay(w)}>
                        Pay {formatRupees(w.consumedPaise ?? 0)} from wallet
                      </Button>
                    </div>
                  </div>
                )}

                {w.status === "completed" && (
                  <p className="text-sm text-ink-secondary">
                    Paid {formatRupees(w.consumedPaise ?? 0)} from your wallet for {w.consumedKwh} kWh
                    {w.completedAt ? ` on ${istDateTime(w.completedAt)}` : ""}. Session complete.
                  </p>
                )}
                {(w.status === "rejected" || w.status === "cancelled") && (
                  <p className="text-sm text-ink-secondary">
                    <span className="font-semibold text-ink">{w.status === "rejected" ? "Declined:" : "Cancelled:"}</span>{" "}
                    {w.statusNote ?? (w.status === "cancelled" ? "Cancelled." : "No reason given.")}
                  </p>
                )}

                {cancellable && (
                  <div className="grid gap-1">
                    <div>
                      <Button variant="outline" size="sm" onClick={() => setToCancel(w)}>
                        Cancel walk-in
                      </Button>
                    </div>
                    <p className="text-xs text-ink-muted">Nothing has been charged, so nothing is refunded. The station is told.</p>
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={toCancel !== null}
        title="Cancel this walk-in?"
        description="Nothing has been charged, so nothing is refunded. The station is told."
        confirmLabel="Cancel walk-in"
        cancelLabel="Keep it"
        busy={busy}
        onConfirm={runCancel}
        onCancel={() => setToCancel(null)}
      />
    </div>
  );
}
